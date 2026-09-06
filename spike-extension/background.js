// background.js - WA Scheduler service worker.
// MV3 SW lifecycle: dies after ~30s idle. ALL persistent state lives in
// chrome.storage.local. Module-level state (Maps, timers) will not survive
// across wakeups; rederive everything on each handler.
//
// Runs as an ES module (manifest background.type = "module") so the
// import below works. Imports must be at top level.

'use strict';

import { effectiveSendAt } from './lib/schedule.js';

try {
  const BUILD_VERSION = '0.6.0';
  const TICK_NAME = 'tick';
  const PERIOD_MIN = 1; // production min for chrome.alarms

  async function getJobs() {
    const { jobs = [] } = await chrome.storage.local.get('jobs');
    return Array.isArray(jobs) ? jobs : [];
  }

  async function saveJobs(jobs) {
    await chrome.storage.local.set({ jobs });
  }

  async function ensureTickAlarm() {
    const existing = await chrome.alarms.get(TICK_NAME);
    if (existing) return;
    chrome.alarms.create(TICK_NAME, {
      delayInMinutes: 1,
      periodInMinutes: PERIOD_MIN,
    });
  }

  async function reinjectIntoOpenTabs() {
    const tabs = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
    for (const tab of tabs) {
      if (!tab.id) continue;
      // Inject the full isolated-world set in manifest order. Reloading
      // the extension on a tab that's already open does NOT auto-update
      // content scripts (Chrome MV3 behaviour) - this is the only path
      // to push updates onto those tabs.
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          files: ['lib/datetime.js', 'picker.js',
                  'content-bridge.js', 'floating-button.js'],
        });
      } catch (e) {
        console.warn('[WA Scheduler] isolated re-inject failed for tab', tab.id, e?.message);
      }
      // MAIN world: separate call (only one world per executeScript).
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          world: 'MAIN',
          files: ['lib/media-store.classic.js', 'injected/main-world.js'],
        });
      } catch (e) {
        console.warn('[WA Scheduler] main re-inject failed for tab', tab.id, e?.message);
      }
    }
  }

  async function injectByFiles(tabs) {
    // Retained as a targeted recovery path for the send-failed fallback in
    // processDueJobs (which only needs MAIN+bridge). Avoid duplicating the
    // full isolated set to keep that path minimal.
    for (const tab of tabs) {
      if (!tab.id) continue;
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          world: 'MAIN',
          files: ['lib/media-store.classic.js', 'injected/main-world.js'],
        });
        await chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          files: ['content-bridge.js'],
        });
      } catch (_) { /* ignore */ }
    }
  }

  chrome.runtime.onInstalled.addListener(async () => {
    try {
      await ensureTickAlarm();
      await reinjectIntoOpenTabs();
    } catch (e) { console.error('[WA Scheduler] onInstalled error', e); }
  });

  chrome.runtime.onStartup.addListener(async () => {
    try {
      await ensureTickAlarm();
      await reinjectIntoOpenTabs();
    } catch (e) { console.error('[WA Scheduler] onStartup error', e); }
  });

  // SW lifecycle: `activate` fires when the SW becomes active in the browser.
  // Optional-chained so a missing API can never take down listener registration.
  try { self.addEventListener?.('activate', (e) => e.waitUntil?.(self.clients.claim?.())); } catch (_) {}

  (async () => {
    try {
      await ensureTickAlarm();
      await reinjectIntoOpenTabs();
    } catch (e) { console.error('[WA Scheduler] cold-boot error', e); }
  })();

  chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name !== TICK_NAME) return;
    try { await processDueJobs(alarm.scheduledTime || Date.now()); }
    catch (e) { console.error('[WA Scheduler] alarm handler error', e); }
  });

  const RETRY_DELAY_MS = 5 * 60 * 1000; // 5 minutes after first miss

  async function processDueJobs(scheduledAt) {
    const jobs = await getJobs();
    if (!jobs.length) return;
    let changed = false;
    const now = scheduledAt || Date.now();

    for (const job of jobs) {
      if (job.status !== 'pending') continue;
      // Skip retry-wait window: a job that missed once sits pending with a
      // retryAt; we don't try again until retryAt elapses.
      if (job.retryAt && now < job.retryAt) continue;
      // Anti-fingerprint jitter: the job fires at a random 0-90s offset
      // past its nominal `at`, so send times don't land on the exact
      // scheduled second. effectiveSendAt is computed once per job and
      // cached on the job so retries reuse the same offset.
      const effAt = job.effAt ?? (job.effAt = effectiveSendAt(job.at));
      if (effAt > now) continue;

      const tab = await findWaWebTab();
      if (!tab) {
        if (job.retryAt) {
          // Already retried once and still no tab - give up permanently.
          finalize(job, 'missed', 'no WhatsApp Web tab open after retry');
          notify('WA Scheduler: message missed', `${job.chatId}: still no WA Web tab at retry.`);
        } else {
          // First miss: park for one retry 5 minutes later, stay pending.
          job.retryAt = now + RETRY_DELAY_MS;
          job.note = `no tab at first try; will retry at ${new Date(job.retryAt).toLocaleTimeString()}`;
          notify('WA Scheduler: message missed (will retry)', `${job.chatId}: no WA Web tab. Retrying in 5 min.`);
        }
        changed = true;
        continue;
      }

      let resp = null;
      let sendError = null;
      try {
        resp = await chrome.tabs.sendMessage(tab.id, {
          type: 'send', chatId: job.chatId, text: job.text,
        });
      } catch (e) { sendError = e?.message || String(e); }

      if (!resp && sendError) {
        try {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id, allFrames: true },
            files: ['lib/media-store.classic.js', 'injected/main-world.js'], world: 'MAIN',
          });
          await chrome.scripting.executeScript({
            target: { tabId: tab.id, allFrames: true },
            files: ['content-bridge.js'],
          });
          await new Promise((r) => setTimeout(r, 800));
          resp = await chrome.tabs.sendMessage(tab.id, {
            type: 'send', chatId: job.chatId, text: job.text,
          });
        } catch (e2) {
          finalize(job, 'failed', `inject+resend failed: ${e2?.message || e2}`);
          notify('WA Scheduler: send failed', `${job.chatId}: inject fallback failed.`);
          changed = true;
          continue;
        }
      }

      if (resp && resp.ok) {
        finalize(job, 'sent', null, scheduledAt);
      } else {
        const reason = (resp && resp.error) || sendError || 'unknown error';
        finalize(job, 'failed', reason);
        notify('WA Scheduler: send failed', `${job.chatId}: ${reason}`);
      }
      changed = true;
    }

    if (changed) await saveJobs(jobs);
  }

  function finalize(job, status, note, sentAt) {
    job.status = status;
    if (note !== undefined) job.note = note;
    if (status === 'sent' && sentAt) job.sentAt = sentAt;
  }

  async function findWaWebTab() {
    const tabs = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
    return tabs.find((t) => t.id && t.discarded !== true) || tabs[0];
  }

  function notify(title, message) {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icon128.png',
      title,
      message,
    });
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    try { return dispatchMessage(msg, sender, sendResponse); }
    catch (e) {
      console.error('[WA Scheduler] dispatch error', e);
      try { sendResponse({ ok: false, error: String(e.message || e) }); } catch (_) {}
      return false;
    }
  });

  function dispatchMessage(msg, sender, sendResponse) {
    if (!msg || typeof msg.type !== 'string') return false;
    switch (msg.type) {
      case 'addJob': {
        getJobs().then((jobs) => {
          const job = {
            id: 'j' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
            chatId: String(msg.chatId || '').trim(),
            text: String(msg.text || ''),
            at: Number(msg.at),
            status: 'pending',
            createdAt: Date.now(),
          };
          if (!job.chatId || !job.at || !job.text) {
            sendResponse({ ok: false, error: 'chatId, at and text are required' });
            return;
          }
          jobs.push(job);
          return saveJobs(jobs).then(() => sendResponse({ ok: true, job }));
        });
        return true;
      }
      case 'listJobs': {
        getJobs().then((jobs) => {
          jobs.sort((a, b) => b.at - a.at);
          sendResponse({ ok: true, jobs });
        });
        return true;
      }
      case 'deleteJob': {
        getJobs().then((jobs) => {
          const next = jobs.filter((j) => j.id !== msg.id);
          if (next.length === jobs.length) {
            sendResponse({ ok: false, error: 'job not found' });
            return;
          }
          return saveJobs(next).then(() => sendResponse({ ok: true }));
        });
        return true;
      }
      case 'cancelJob': {
        getJobs().then((jobs) => {
          const j = jobs.find((x) => x.id === msg.id);
          if (!j) { sendResponse({ ok: false, error: 'job not found' }); return; }
          if (j.status !== 'pending') {
            sendResponse({ ok: false, error: 'job already ' + j.status });
            return;
          }
          j.status = 'cancelled';
          j.note = 'cancelled by user';
          return saveJobs(jobs).then(() => sendResponse({ ok: true }));
        });
        return true;
      }
      case 'updateJob': {
        // Edit a pending job's text and/or scheduled time. chatId is
        // intentionally immutable (change it by delete + re-create).
        getJobs().then((jobs) => {
          const j = jobs.find((x) => x.id === msg.id);
          if (!j) { sendResponse({ ok: false, error: 'job not found' }); return; }
          if (j.status !== 'pending') {
            sendResponse({ ok: false, error: 'only pending jobs can be edited' });
            return;
          }
          if (msg.text !== undefined) j.text = String(msg.text);
          if (msg.at !== undefined) {
            const at = Number(msg.at);
            if (!at) { sendResponse({ ok: false, error: 'invalid at' }); return; }
            j.at = at;
            // Reschedule the jitter offset for the new time.
            delete j.effAt;
          }
          return saveJobs(jobs).then(() => sendResponse({ ok: true, job: j }));
        });
        return true;
      }
      case 'processNow': {
        processDueJobs(Date.now() + 60_000).then(() => sendResponse({ ok: true }));
        return true;
      }
      case 'currentChatReport': {
        currentChatCache = msg.chat || null;
        chrome.runtime.sendMessage({ type: 'currentChat', chat: currentChatCache })
          .catch(() => {});
        sendResponse({ ok: true });
        return false;
      }
      case 'getCurrentChat': {
        sendResponse({ ok: true, chat: currentChatCache });
        return false;
      }
      case 'health': {
        // Forward to the WA Web tab's MAIN world via content-bridge.
        chrome.tabs.query({ url: 'https://web.whatsapp.com/*' })
          .then(async (tabs) => {
            const t = tabs.find((x) => x.id && x.discarded !== true) || tabs[0];
            if (!t || !t.id) return { state: 'red', reasons: ['no WA Web tab'] };
            return new Promise((resolve) => {
              try {
                chrome.tabs.sendMessage(t.id, { type: 'health' }, (resp) => {
                  if (chrome.runtime.lastError) { resolve({ state: 'red', reasons: ['bridge unreachable'] }); return; }
                  resolve(resp && resp.ok ? resp.result : { state: 'red', reasons: ['main-world error'] });
                });
              } catch (_) { resolve({ state: 'red', reasons: ['forward failed'] }); }
            });
          })
          .then((h) => sendResponse({ ok: true, result: h }))
          .catch(() => sendResponse({ ok: true, result: { state: 'red', reasons: ['SW error'] } }));
        return true;
      }
      case 'getCurrentChatFresh': {
        // Ask WA Web MAIN world for a fresh current-chat resolution. This
        // bypasses any cached state and re-runs the full readHeaderName ->
        // findChatByName (including IDB fallback) chain.
        //
        // MV3 gotcha: chrome.tabs.sendMessage callback fires after channel
        // closes for this listener, so wrap the inner callback in a
        // Promise and resolve from the outer .then.
        chrome.tabs.query({ url: 'https://web.whatsapp.com/*' })
          .then(async (tabs) => {
            const t = tabs.find((x) => x.id && x.discarded !== true) || tabs[0];
            if (!t || !t.id) return null;
            return new Promise((resolve) => {
              try {
                chrome.tabs.sendMessage(t.id, { type: 'getCurrentChatAsync' }, (resp) => {
                  if (chrome.runtime.lastError) { resolve(null); return; }
                  resolve(resp && resp.ok ? (resp.result || null) : null);
                });
              } catch (_) { resolve(null); }
            });
          })
          .then((chat) => {
            if (chat) currentChatCache = chat;
            sendResponse({ ok: true, chat });
          })
          .catch(() => sendResponse({ ok: true, chat: null }));
        return true;
      }
      case 'getRecentChats': {
        chrome.tabs.query({ url: 'https://web.whatsapp.com/*' })
          .then(async (tabs) => {
            const results = await Promise.all(tabs.map((t) => new Promise((resolve) => {
              try {
                chrome.tabs.sendMessage(t.id, { type: 'getRecentChats' }, (resp) => {
                    if (chrome.runtime.lastError) resolve(null);
                    else resolve(resp && resp.ok ? (resp.result || resp.chats) : null);
                  });
              } catch (_) { resolve(null); }
            })));
            const merged = [];
            const seen = new Set();
            for (const arr of results) {
              if (!arr) continue;
              for (const c of arr) {
                if (c && c.wid && !seen.has(c.wid)) { seen.add(c.wid); merged.push(c); }
              }
            }
            sendResponse({ ok: true, chats: merged.slice(0, 50) });
          });
        return true;
      }
      case 'reinjectMe': {
        // Called by content-bridge.js on its own tab. Force re-injection of
        // MAIN-world + bridge so the latest source actually re-runs (the
        // browser skips executeScript({files}) when the URL is unchanged).
        reinjectIntoOpenTabs()
          .then(() => sendResponse({ ok: true }))
          .catch((e) => sendResponse({ ok: false, error: String(e.message || e) }));
        return true;
      }
      case 'forceReinject': {
        reinjectIntoOpenTabs()
          .then(() => sendResponse({ ok: true }))
          .catch((e) => sendResponse({ ok: false, error: String(e.message || e) }));
        return true;
      }
    }
    return false;
  }

  let currentChatCache = null;
} catch (e) {
  console.error('[WA Scheduler] FATAL init error', e);
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === '_ping') {
      sendResponse({ ok: false, fatal: String(e.message || e) });
      return false;
    }
    return false;
  });
}