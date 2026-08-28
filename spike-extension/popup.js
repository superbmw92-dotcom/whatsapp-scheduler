// popup.js - WA Scheduler popup UI (the only UI surface; replaces the
// abandoned sidepanel because WhatsApp Web on your machine is a PWA app
// window, which can't host a side panel).
//
// State model:
// - currentChat (live from MAIN world via SW broadcast)
// - jobs (from SW storage, refreshed every render)
//
// MV3 popups run in the extension origin - they can chrome.runtime.sendMessage
// directly to the service worker.

'use strict';

import { mergeCurrentChatReports } from './lib/popup-refresh.js';
import { decideChatIdAutoFill } from './lib/popup-autofill.js';

const $ = (id) => document.getElementById(id);
const statusEl = $('status');

let currentChat = null;
let allJobsCache = [];   // last fetched jobs, for the filter dropdown
// Track whether the user has manually typed into the Chat ID input. The
// auto-fill rule (lib/popup-autofill.js) refuses to overwrite a value
// the user has touched, so a stray SW broadcast doesn't clobber an
// intentional choice.
let chatIdUserTouched = false;

function setStatus(text, kind) {
  statusEl.textContent = text || '';
  statusEl.className = 'status' + (kind ? ' ' + kind : '');
  if (text) {
    clearTimeout(setStatus._t);
    setStatus._t = setTimeout(() => setStatus(''), 4000);
  }
}

// Job filter (Slice 11): dropdown of chats that have jobs. Empty = all.
function renderFilterOptions() {
  const sel = $('jobFilter');
  const prev = sel.value;
  const byChat = new Map();
  for (const j of allJobsCache) {
    if (!byChat.has(j.chatId)) byChat.set(j.chatId, 0);
    byChat.set(j.chatId, byChat.get(j.chatId) + 1);
  }
  sel.innerHTML = '';
  const optAll = document.createElement('option');
  optAll.value = '';
  optAll.textContent = `All chats (${allJobsCache.length})`;
  sel.appendChild(optAll);
  for (const [chatId, n] of byChat) {
    const o = document.createElement('option');
    o.value = chatId;
    o.textContent = `${chatId} (${n})`;
    sel.appendChild(o);
  }
  sel.value = byChat.has(prev) ? prev : '';
}

function renderCurrent() {
  if (!currentChat) {
    $('currentName').textContent = 'No chat selected';
    $('currentWid').textContent = 'Open a chat in WhatsApp Web (regular tab) to auto-fill.';
    $('currentWid').classList.remove('missing');
    $('currentBtn').hidden = true;
    maybeAutoFillChatId();
    return;
  }
  $('currentName').textContent = currentChat.name || '(unnamed)';
  if (currentChat.wid) {
    $('currentWid').textContent = currentChat.wid;
    $('currentWid').classList.remove('missing');
    $('currentBtn').hidden = false;
  } else {
    $('currentWid').textContent = '(no wid yet — click the chat inside WhatsApp Web first)';
    $('currentWid').classList.add('missing');
    $('currentBtn').hidden = true;
  }
  maybeAutoFillChatId();
}

// Auto-fill the Chat ID input from the current chat, but only when the
// rules in lib/popup-autofill.js allow it (no manual user input, no
// pre-existing value, wid actually resolved).
function maybeAutoFillChatId() {
  const chatIdInput = $('chatId');
  if (!chatIdInput) return;
  // Edit-mode disables the input; never touch it.
  if (chatIdInput.readOnly) return;
  const decision = decideChatIdAutoFill({
    currentChat,
    inputValue: chatIdInput.value,
    userTouched: chatIdUserTouched,
  });
  if (decision.action === 'fill' && decision.wid) {
    chatIdInput.value = decision.wid;
    // The fill itself was programmatic, not user-driven - don't set
    // chatIdUserTouched here. Subsequent manual edits will set it.
  }
}

function renderJobs(jobs) {
  allJobsCache = jobs;
  renderFilterOptions();
  const filter = $('jobFilter').value;
  const visible = filter ? jobs.filter((j) => j.chatId === filter) : jobs;
  const ul = $('jobs');
  if (!visible.length) {
    ul.innerHTML = `<li class="empty">${jobs.length ? 'No jobs for this chat.' : 'No scheduled messages yet.'}</li>`;
    return;
  }
  ul.innerHTML = '';
  visible.forEach((j) => {
    const li = document.createElement('li');
    const when = new Date(j.at).toLocaleString();
    const meta = [
      `<span class="badge ${j.status}">${j.status}</span>`,
      ` ${when}`,
      ` · ${j.chatId || '(no chatId)'}`,
    ].join('');
    const note = j.note ? ` — ${escapeHtml(j.note)}` : '';
    li.innerHTML = `
      <div class="meta">${meta}${j.status === 'sent' ? ` · sent ${new Date(j.sentAt || j.at).toLocaleTimeString()}` : ''}</div>
      <div class="actions">
        ${j.status === 'pending' ? `<button data-act="edit" data-id="${j.id}">Edit</button>` : ''}
        ${j.status === 'pending' ? `<button data-act="cancel" data-id="${j.id}">Cancel</button>` : ''}
        <button data-act="delete" data-id="${j.id}" class="danger">Delete</button>
      </div>
      <div class="text">${escapeHtml(j.text || '')}${note ? ' — ' + escapeHtml(j.note) : ''}</div>
    `;
    ul.appendChild(li);
  });
  ul.querySelectorAll('button[data-act]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      const act = btn.dataset.act;
      if (act === 'edit') {
        const job = allJobsCache.find((x) => x.id === id);
        if (job) startEdit(job);
      } else if (act === 'cancel') {
        const r = await chrome.runtime.sendMessage({ type: 'cancelJob', id });
        if (!r || !r.ok) setStatus(r?.error || 'cancel failed', 'error');
        else { setStatus('Cancelled.', 'ok'); await refreshJobs(); }
      } else if (act === 'delete') {
        const r = await chrome.runtime.sendMessage({ type: 'deleteJob', id });
        if (!r || !r.ok) setStatus(r?.error || 'delete failed', 'error');
        else { if (editingJob && editingJob.id === id) cancelEdit(); await refreshJobs(); }
      }
    });
  });
}

// ===== Edit mode (popup) =====
let editingJob = null;

function startEdit(job) {
  editingJob = job;
  const chatIdInput = $('chatId');
  chatIdInput.value = job.chatId;
  chatIdInput.readOnly = true;
  chatIdInput.style.opacity = '0.55';
  // The pre-populated value is intentional (we're editing this job's
  // target chat). Lock auto-fill out for the duration of edit-mode.
  chatIdUserTouched = true;
  $('text').value = job.text || '';
  $('at').value = window.WADate.formatInputValue(new Date(job.at));
  $('scheduleBtn').textContent = 'Update';
  $('scheduleBtn').dataset.mode = 'edit';
  $('sendNowBtn').hidden = true;
  setStatus('Editing job — change message/time, then Update.', 'ok');
  $('text').focus();
}

function cancelEdit() {
  editingJob = null;
  const chatIdInput = $('chatId');
  chatIdInput.readOnly = false;
  chatIdInput.style.opacity = '';
  chatIdInput.value = '';
  // Re-arm auto-fill: we cleared the input, so the next currentChat
  // broadcast should fill it (subject to the regular rules).
  chatIdUserTouched = false;
  $('text').value = '';
  const dt = new Date(Date.now() + 5 * 60 * 1000);
  dt.setSeconds(0, 0);
  $('at').value = window.WADate.formatInputValue(dt);
  $('scheduleBtn').textContent = 'Schedule';
  delete $('scheduleBtn').dataset.mode;
  $('sendNowBtn').hidden = false;
  setStatus('');
  // Re-render the current chat header so the (now empty) input gets
  // re-filled if the rules allow.
  renderCurrent();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

async function refreshJobs() {
  try {
    const r = await chrome.runtime.sendMessage({ type: 'listJobs' });
    if (r && r.ok) renderJobs(r.jobs);
  } catch (e) { setStatus('SW unreachable: ' + e.message, 'error'); }
}

async function refreshCurrent() {
  // Two parallel reads:
  //  - cache: SW's last known currentChat (cheap, may be stale if user
  //    switched chats while popup was closed)
  //  - fresh: direct probe of WA Web's main-world (slower, but reflects
  //    the current page header right now)
  // The merge rule (see lib/popup-refresh.js) prefers fresh wid when it
  // differs; otherwise keeps cache so we never regress from "real wid"
  // to "name only".
  const [cacheReport, freshReport] = await Promise.all([
    chrome.runtime.sendMessage({ type: 'getCurrentChat' })
      .then((r) => (r && r.ok ? r.chat : null))
      .catch(() => null),
    chrome.runtime.sendMessage({ type: 'getCurrentChatFresh' })
      .then((r) => (r && r.ok ? r.chat : null))
      .catch(() => null),
  ]);
  const merged = mergeCurrentChatReports(cacheReport, freshReport);
  if (merged) {
    currentChat = merged;
    renderCurrent();
  }
}

function fillFromCurrent() {
  if (!currentChat || !currentChat.wid) {
    setStatus('No current chat - open the chat in WA Web first.', 'error');
    return;
  }
  $('chatId').value = currentChat.wid;
  // Explicit "Use current chat" click is intentional - lock auto-fill
  // out so a future SW broadcast doesn't clobber it.
  chatIdUserTouched = true;
  $('text').focus();
}

async function togglePicker() {
  const p = $('picker');
  if (!p.hidden) { p.hidden = true; return; }
  p.hidden = false;
  $('chatList').innerHTML = '<li style="padding:10px 14px; color:var(--muted); font-size:12px;">Loading…</li>';
  try {
    const r = await chrome.runtime.sendMessage({ type: 'getRecentChats' });
    if (!r || !r.ok || !r.chats || !r.chats.length) {
      $('chatList').innerHTML = '<li style="padding:10px 14px; color:var(--muted); font-size:12px;">No chats available. Open WA Web (regular tab) so it can sync.</li>';
      return;
    }
    $('chatList').innerHTML = '';
    r.chats.forEach((c) => {
      const li = document.createElement('li');
      li.style.cssText = 'padding:6px 14px; border-top:1px solid var(--border); cursor:pointer; font-size:12px;';
      li.innerHTML = `<div style="font-weight:600">${escapeHtml(c.name)}</div><div style="font-size:10px; color:var(--muted); font-family:monospace">${escapeHtml(c.wid)}${c.isGroup ? ' · group' : ''}</div>`;
      li.addEventListener('click', () => {
        $('chatId').value = c.wid;
        // Picker click is intentional - same lock-out as the "Use
        // current chat" button. Once the user has picked, the input
        // is theirs and auto-fill backs off.
        chatIdUserTouched = true;
        $('text').focus();
        p.hidden = true;
        setStatus(`Filled: ${c.name}`, 'ok');
      });
      $('chatList').appendChild(li);
    });
  } catch (e) {
    $('chatList').innerHTML = `<li style="padding:10px 14px; color:var(--danger); font-size:12px;">Error: ${escapeHtml(String(e.message || e))}</li>`;
  }
}

async function schedule() {
  const chatId = $('chatId').value.trim();
  const text = $('text').value;
  const atVal = window.WADate.parseInputValue($('at').value);
  const at = atVal ? atVal.getTime() : 0;
  if (!chatId || !text || !at) {
    setStatus('Fill all fields.', 'error'); return;
  }
  if (at <= Date.now()) {
    setStatus('Send-at must be in the future.', 'error'); return;
  }
  try {
    // Update mode (edit flow) vs new-job mode.
    if ($('scheduleBtn').dataset.mode === 'edit' && editingJob) {
      const r = await chrome.runtime.sendMessage({ type: 'updateJob', id: editingJob.id, text, at });
      if (!r || !r.ok) { setStatus(r?.error || 'update failed', 'error'); return; }
      setStatus('Updated.', 'ok');
      cancelEdit();
      await refreshJobs();
      return;
    }
    const r = await chrome.runtime.sendMessage({
      type: 'addJob', chatId, text, at,
    });
    if (!r || !r.ok) { setStatus(r?.error || 'add failed', 'error'); return; }
    setStatus('Scheduled.', 'ok');
    $('text').value = '';
    await refreshJobs();
  } catch (e) { setStatus('addJob error: ' + e.message, 'error'); }
}

async function sendNow() {
  const chatId = $('chatId').value.trim();
  const text = $('text').value;
  if (!chatId || !text) { setStatus('Need chatId + text.', 'error'); return; }
  try {
    const r = await chrome.runtime.sendMessage({
      type: 'addJob',
      chatId,
      text,
      at: Date.now() - 1000,
    });
    if (!r || !r.ok) { setStatus(r?.error || 'enqueue failed', 'error'); return; }
    await chrome.runtime.sendMessage({ type: 'processNow' });
    setStatus('Sent.', 'ok');
    await refreshJobs();
  } catch (e) { setStatus('send error: ' + e.message, 'error'); }
}

// Wire up.
$('scheduleBtn').addEventListener('click', schedule);
$('sendNowBtn').addEventListener('click', sendNow);
$('currentBtn').addEventListener('click', fillFromCurrent);
$('pickBtn').addEventListener('click', togglePicker);
$('jobFilter').addEventListener('change', () => renderJobs(allJobsCache));
// Once the user types into the Chat ID field, auto-fill backs off
// permanently (until they cancel edit or submit a job). The decision
// is centralised in lib/popup-autofill.js, which checks this flag.
$('chatId').addEventListener('input', () => {
  chatIdUserTouched = true;
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && editingJob) cancelEdit();
});

// Datetime picker (calendar + clock dial) on the Send-at input.
// WAPicker comes from picker.js loaded by popup.html before this script.
window.WAPicker.attachPicker({ input: $('at') });

// SW broadcasts currentChat updates.
chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'currentChat') {
    currentChat = msg.chat || null;
    renderCurrent();
  }
});

// Initial render + refresh loops.
refreshCurrent();
refreshJobs();
setInterval(refreshJobs, 4000);

// Default the Send-at input to 5 minutes from now (picker display format).
(function () {
  const dt = new Date(Date.now() + 5 * 60 * 1000);
  dt.setSeconds(0, 0);
  $('at').value = window.WADate.formatInputValue(dt);
})();