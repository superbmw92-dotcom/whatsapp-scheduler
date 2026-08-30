// floating-button.js - WA Scheduler floating trigger button.
//
// Responsibilities (isolated world on web.whatsapp.com):
// 1. Inject a small green floating button positioned just above WA Web's
//    mic icon, only when a chat conversation is open.
// 2. On click, fetch the current chat from the SW and open an in-page
//    modal that mirrors the popup's full UI (new + list + cancel/delete).
// 3. Render the button only when the user is on a chat detail page (i.e.
//    the conversation header is visible). Hide it on the chat list, login,
//    or other full-page WA Web screens.
//
// The modal is a self-contained UI built with vanilla DOM - it does NOT
// reuse the popup.html / popup.js because those run in the extension
// origin, not inside the WA Web page.

'use strict';
// Idempotent guard: chrome.scripting.executeScript on a tab that the
// manifest already auto-injects into will run this twice. Top-level
// const declarations throw SyntaxError on re-execution, so wrap the
// whole body so it bails out after the first load.
(function () {
  if (globalThis.__WA_LOAD_FAB__) return;
  globalThis.__WA_LOAD_FAB__ = true;


(function () {
  if (window.__WA_FLOAT__) return;
  window.__WA_FLOAT__ = true;

  // ===== Style ===========================================================

  const STYLE_ID = 'wa-scheduler-floating-style';
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = `
      .wa-fab {
        position: fixed !important;
        right: 16px !important;
        bottom: 88px !important;
        width: 44px !important;
        height: 44px !important;
        border-radius: 50% !important;
        background: #25d366 !important;
        color: #062c19 !important;
        border: none !important;
        box-shadow: 0 4px 12px rgba(0,0,0,0.25) !important;
        cursor: pointer !important;
        z-index: 2147483600 !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        padding: 0 !important;
        transition: transform 0.15s, box-shadow 0.15s !important;
      }
      .wa-fab svg {
        width: 24px !important;
        height: 24px !important;
        display: block !important;
      }
      .wa-fab:hover { transform: scale(1.05) !important; box-shadow: 0 6px 16px rgba(0,0,0,0.30) !important; }
      .wa-fab[hidden] { display: none !important; }
      .wa-fab.wa-fab-yellow { background: #d29922 !important; }
      .wa-fab.wa-fab-red { background: #f85149 !important; }

      .wa-modal-back {
        position: fixed !important; inset: 0 !important; background: rgba(0,0,0,0.55) !important;
        z-index: 2147483640 !important; display: flex !important;
        align-items: center !important; justify-content: center !important;
        font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
        color: #e6edf3 !important;
      }
      .wa-modal {
        width: 380px !important; max-width: 92vw !important; max-height: 86vh !important; overflow: auto !important;
        background: #0d1117 !important; border: 1px solid #30363d !important; border-radius: 12px !important;
        box-shadow: 0 12px 40px rgba(0,0,0,0.5) !important;
      }
      .wa-modal h1 { font-size: 14px !important; margin: 0 !important; padding: 12px 14px !important; border-bottom: 1px solid #30363d !important; display: flex !important; align-items: center !important; justify-content: space-between !important; }
      .wa-modal h1 .dot { width: 8px !important; height: 8px !important; border-radius: 50% !important; background: #25d366 !important; display: inline-block !important; margin-right: 6px !important; }
      .wa-modal h1 .close { cursor: pointer !important; color: #8b949e !important; background: none !important; border: none !important; font-size: 18px !important; line-height: 1 !important; padding: 2px 6px !important; }
      .wa-modal h1 .close:hover { color: #e6edf3 !important; }
      .wa-modal .current { padding: 10px 14px !important; border-bottom: 1px solid #30363d !important; background: #161b22 !important; }
      .wa-modal .current-label { font-size: 11px !important; text-transform: uppercase !important; color: #8b949e !important; letter-spacing: 0.5px !important; }
      .wa-modal .current-name { font-size: 14px !important; font-weight: 600 !important; margin-top: 2px !important; }
      .wa-modal .current-wid { font-size: 11px !important; color: #8b949e !important; margin-top: 2px !important; font-family: monospace !important; word-break: break-all !important; }
      .wa-modal .current-wid.missing { color: #d29922 !important; }
      .wa-modal .form { padding: 10px 14px !important; border-bottom: 1px solid #30363d !important; }
      .wa-modal .form label { display: block !important; font-size: 11px !important; color: #8b949e !important; margin-top: 8px !important; }
      .wa-modal .form label:first-child { margin-top: 0 !important; }
      .wa-modal .form input, .wa-modal .form textarea {
        width: 100% !important; box-sizing: border-box !important; background: #0d1117 !important; color: #e6edf3 !important;
        border: 1px solid #30363d !important; border-radius: 6px !important; padding: 6px 8px !important;
        font: inherit !important; margin-top: 3px !important;
      }
      .wa-modal .form textarea { height: 56px !important; resize: vertical !important; font-family: inherit !important; }
      .wa-modal .row { display: flex !important; gap: 6px !important; margin-top: 10px !important; }
      .wa-modal .btn {
        flex: 1 !important; padding: 6px 10px !important; border-radius: 6px !important; border: 1px solid #30363d !important;
        background: #161b22 !important; color: #e6edf3 !important; cursor: pointer !important; font: inherit !important;
      }
      .wa-modal .btn:hover { background: #30363d !important; }
      .wa-modal .btn-primary { background: #25d366 !important; border-color: #25d366 !important; color: #062c19 !important; font-weight: 600 !important; }
      .wa-modal .btn-primary:hover { background: #20bd5c !important; }
      .wa-modal .status { padding: 6px 14px !important; font-size: 11px !important; color: #8b949e !important; min-height: 18px !important; }
      .wa-modal .status.error { color: #f85149 !important; }
      .wa-modal .status.ok { color: #3fb950 !important; }
      .wa-modal ul.jobs { list-style: none !important; margin: 0 !important; padding: 0 !important; }
      .wa-modal ul.jobs li {
        padding: 8px 14px !important; border-top: 1px solid #30363d !important; font-size: 12px !important;
        display: grid !important; grid-template-columns: 1fr auto !important; gap: 4px 8px !important;
      }
      .wa-modal ul.jobs li .meta { font-size: 10px !important; color: #8b949e !important; }
      .wa-modal ul.jobs li .text { grid-column: 1 / 3 !important; white-space: pre-wrap !important; word-break: break-word !important; }
      .wa-modal ul.jobs li .actions { display: flex !important; gap: 4px !important; align-items: flex-start !important; }
      .wa-modal ul.jobs li .actions button {
        background: transparent !important; border: 1px solid #30363d !important; color: #8b949e !important;
        border-radius: 4px !important; padding: 2px 6px !important; font-size: 10px !important; cursor: pointer !important;
      }
      .wa-modal ul.jobs li .actions button:hover { color: #e6edf3 !important; border-color: #e6edf3 !important; }
      .wa-modal ul.jobs li .actions .danger:hover { color: #f85149 !important; border-color: #f85149 !important; }
      .wa-modal .badge { display: inline-block !important; padding: 1px 6px !important; border-radius: 10px !important; font-size: 10px !important; font-weight: 600 !important; text-transform: uppercase !important; }
      .wa-modal .badge.pending { background: #1f6feb44 !important; color: #58a6ff !important; }
      .wa-modal .badge.sent { background: #23863644 !important; color: #3fb950 !important; }
      .wa-modal .badge.failed { background: #da363344 !important; color: #f85149 !important; }
      .wa-modal .badge.missed { background: #9e6a0344 !important; color: #d29922 !important; }
      .wa-modal .badge.cancelled { background: #6e768144 !important; color: #8b949e !important; }
      .wa-modal .empty { padding: 18px 14px !important; text-align: center !important; color: #8b949e !important; font-size: 12px !important; }
    `;
    document.head.appendChild(s);
  }

  // ===== Floating button =================================================

  const BTN_ID = 'wa-scheduler-fab';
  // SVG calendar glyph that matches the extension icon (Blueticks-style
  // green badge with a small white calendar). Inline so we don't depend
  // on web-accessible resources or PNG fallback sizing.
  const FAB_SVG = `
    <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <rect x="2" y="4" width="20" height="18" rx="3" ry="3" fill="none" stroke="#ffffff" stroke-width="1.6"/>
      <line x1="2" y1="9" x2="22" y2="9" stroke="#ffffff" stroke-width="1.6"/>
      <line x1="8" y1="2" x2="8" y2="6" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round"/>
      <line x1="16" y1="2" x2="16" y2="6" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round"/>
      <circle cx="9" cy="14" r="1.6" fill="#ffffff"/>
    </svg>
  `;

  function ensureButton() {
    if (document.getElementById(BTN_ID)) return document.getElementById(BTN_ID);
    const btn = document.createElement('button');
    btn.id = BTN_ID;
    btn.className = 'wa-fab';
    btn.title = 'WA Scheduler';
    btn.setAttribute('aria-label', 'WA Scheduler');
    btn.innerHTML = FAB_SVG;
    btn.hidden = true;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openModal();
    });
    document.body.appendChild(btn);
    return btn;
  }

  // Position the button just above WA Web's mic icon. We anchor to the
  // footer compose area and offset upward. If we can't find the compose
  // footer (e.g. WA Web redesign), fall back to fixed bottom-right.
  function positionButton() {
    const btn = document.getElementById(BTN_ID);
    if (!btn) return;
    // WA Web's compose footer selector (stable in recent builds).
    const compose = document.querySelector('footer[data-testid="conversation-compose-box-input"]')
      || document.querySelector('[data-testid="conversation-compose-box-input"]')
      || document.querySelector('div[data-testid="message-composer"]');
    if (compose) {
      const r = compose.getBoundingClientRect();
      btn.style.position = 'fixed';
      btn.style.left = (window.innerWidth - 80) + 'px';
      btn.style.top = (r.top - 56) + 'px';
      btn.style.right = 'auto';
      btn.style.bottom = 'auto';
    } else {
      btn.style.left = 'auto';
      btn.style.right = '16px';
      btn.style.top = 'auto';
      btn.style.bottom = '88px';
    }
  }

  function isChatOpen() {
    return !!document.querySelector('[data-testid="conversation-header"]');
  }

  // Health-driven FAB coloring: green = all modules OK, yellow = degraded
  // (secondary module missing, still send-capable), red = cannot send.
  // Cached so we don't spam the SW every tick; re-check every ~15s.
  let healthCache = null;
  let healthCheckedAt = 0;
  async function getHealth() {
    const now = Date.now();
    if (healthCache && now - healthCheckedAt < 15000) return healthCache;
    try {
      const r = await chrome.runtime.sendMessage({ type: 'health' });
      healthCache = (r && r.ok) ? r.result : { state: 'red', reasons: ['health unreachable'] };
    } catch (_) {
      healthCache = { state: 'red', reasons: ['SW unreachable'] };
    }
    healthCheckedAt = now;
    return healthCache;
  }

  async function tick() {
    const btn = document.getElementById(BTN_ID);
    if (!btn) return;
    btn.hidden = !isChatOpen();
    if (!btn.hidden) {
      positionButton();
      const h = await getHealth();
      btn.classList.remove('wa-fab-red', 'wa-fab-yellow');
      if (h.state === 'red') btn.classList.add('wa-fab-red');
      else if (h.state === 'yellow') btn.classList.add('wa-fab-yellow');
      btn.title = h.state === 'green'
        ? 'WA Scheduler'
        : `WA Scheduler (${h.state}: ${h.reasons.join('; ')})`;
    }
  }

  // ===== Modal ===========================================================

  let modalRoot = null;
  let currentChat = null;
  let refreshTimer = null;
  // Track whether the user has manually typed into the Chat ID input.
  // Mirrors popup.js's chatIdUserTouched flag; same rule (see
  // lib/popup-autofill.js in the popup) - auto-fill backs off
  // permanently once the user has touched the field.
  let chatIdUserTouched = false;
  // Module-level handle for the currentChat broadcast listener so
  // closeModal() can removeListener with the same reference. Without
  // the symmetric removeListener the modal leaks a listener every
  // time it opens, and after a few opens the broadcast handler fires
  // for closed modals - classic "forgot to unhook" bug.
  let currentChatListener = null;

  function el(tag, attrs = {}, children = []) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') e.className = v;
      else if (k === 'style') e.setAttribute('style', v);
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else if (v !== null && v !== undefined) e.setAttribute(k, v);
    }
    for (const c of children) {
      if (typeof c === 'string') e.appendChild(document.createTextNode(c));
      else if (c) e.appendChild(c);
    }
    return e;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function closeModal() {
    if (modalRoot) {
      modalRoot.remove();
      modalRoot = null;
    }
    if (refreshTimer) {
      clearInterval(refreshTimer);
      refreshTimer = null;
    }
    // Symmetric remove: the listener openModal added must come off
    // before modalRoot disappears, otherwise a stray broadcast after
    // close still hits the (now stale) handler. The
    // tests/wiring.test.js static check enforces this pairing.
    if (currentChatListener) {
      try { chrome.runtime.onMessage.removeListener(currentChatListener); } catch (_) {}
      currentChatListener = null;
    }
  }

  // Single setter for `currentChat` so the wiring rule "every write
  // triggers a render" is enforced in ONE place. Direct assignments
  // elsewhere are an anti-pattern: the openModal fallback chain
  // (steps 1-4 below) and the broadcast listener all funnel here.
  // Why this matters: if a future caller sets currentChat without
  // going through applyCurrentChat, the pending list silently freezes
  // at the previous chat - the exact bug the wiring test guards.
  function applyCurrentChat(newChat) {
    currentChat = newChat || null;
    // If the modal is up, re-render so the user sees the switch. We
    // always call refreshJobs() (not just renderJobs with the cached
    // list) so a job that landed in the last 4s of polling is
    // reflected - this matches popup.js's broadcast behaviour.
    if (modalRoot) refreshJobs();
  }

  async function openModal() {
    if (modalRoot) return;
    ensureStyle();
    try {
    // Step 1: try SW cache (set by the MAIN-world watcher).
    try {
      const r = await chrome.runtime.sendMessage({ type: 'getCurrentChat' });
      if (r && r.ok) applyCurrentChat(r.chat || null);
    } catch (_) { /* ignore */ }

    // Step 2: if SW cache didn't yield a wid, ask WA Web MAIN world
    // directly. This goes through readHeaderName -> findChatByName (which
    // now also tries IndexedDB) - same path the watcher uses, but
    // invoked at modal-open time so we always get the freshest state.
    if (!currentChat || !currentChat.wid) {
      try {
        const r = await chrome.runtime.sendMessage({ type: 'getCurrentChatFresh' });
        if (r && r.ok && r.chat && r.chat.wid) {
          applyCurrentChat(r.chat);
        }
      } catch (_) { /* ignore */ }
    }

    // Step 3: read recent chats so the picker can always work.
    let recentChats = [];
    try {
      const r = await chrome.runtime.sendMessage({ type: 'getRecentChats' });
      if (r && r.ok && r.chats) recentChats = r.chats;
    } catch (_) { /* ignore */ }

    // Step 4: cross-check by reading the header title in WA Web and finding
    // it in recentChats. This is a last-ditch fallback in case the SW
    // path returned nothing (e.g. main-world still loading).
    if ((!currentChat || !currentChat.wid) && recentChats.length) {
      try {
        const headerTitle = document.querySelector(
          '[data-testid="conversation-info-header-chat-title"]'
        )?.textContent?.trim();
        // Debug
        try {
          console.log('[WA Scheduler] step4 debug', JSON.stringify({
            headerTitle,
            recentCount: recentChats.length,
            recentNamesSample: recentChats.slice(0, 3).map((c) => ({ name: JSON.stringify(c.name), wid: c.wid })),
          }));
        } catch (_) {}
        if (headerTitle) {
          const hit = recentChats.find((c) => c.name === headerTitle)
            || recentChats.find((c) => c.name && headerTitle.startsWith(c.name))
            || recentChats.find((c) => c.name && c.name.startsWith(headerTitle));
          if (hit && hit.wid) {
            applyCurrentChat({ wid: hit.wid, name: hit.name, isGroup: hit.isGroup });
          }
        }
      } catch (_) { /* ignore */ }
    }

        // ===== Begin fallback chain in background =====
    // The 4 steps must complete before we render the modal so the user
    // sees the resolved wid + name immediately. But the SW cache path is
    // synchronous, the fresh path runs through MAIN world (potentially
    // slow), and the recentChats call is async. We await all of them.
    //
    // Render the modal first with whatever we have, then update the top
    // header as better data arrives. This way the user always sees
    // immediate feedback (no 30s wait).
    //
    // Render happens below; the update logic runs against modalRoot.
    const chatName = currentChat?.name || '(no chat selected)';
    const chatWid = currentChat?.wid || '';
    const hasWid = !!chatWid;

    const nameEl = el('div', { class: 'current-name' }, [chatName]);
    const widEl = el('div', { class: 'current-wid' + (hasWid ? '' : ' missing') },
      [hasWid ? chatWid : '(no wid resolved - pick below or paste manually)']);

    const chatIdInput = el('input', { id: 'wa-chatId', placeholder: '60123456789@c.us or 1203...@g.us', value: chatWid });
    const textInput = el('textarea', { id: 'wa-text', placeholder: 'Type the message to schedule...' });
    const atInput = el('input', { id: 'wa-at', type: 'text', placeholder: 'MM/DD/YYYY hh:mm AM/PM', autocomplete: 'off' });
    const statusEl = el('div', { id: 'wa-status', class: 'status' });

    // default at = 5 min from now, in the picker's display format
    const dt = new Date(Date.now() + 5 * 60 * 1000);
    dt.setSeconds(0, 0);
    atInput.value = WADate.formatInputValue(dt);

    const recentList = el('ul', { id: 'wa-chatList' });
    if (!hasWid && recentChats.length) {
      recentChats.forEach((c) => {
        const li = el('li', {
          style: 'padding:6px 14px; border-top:1px solid #30363d; cursor:pointer; font-size:12px;',
          onclick: () => {
            chatIdInput.value = c.wid;
            // Picker click is intentional - same lock-out as popup.js's
            // picker click handler. Once the user has picked, the input
            // is theirs and auto-fill backs off.
            chatIdUserTouched = true;
            textInput.focus();
          },
        }, [
          el('div', { style: 'font-weight:600' }, [c.name]),
          el('div', { style: 'font-size:10px; color:#8b949e; font-family:monospace' },
            [c.wid + (c.isGroup ? ' · group' : '')]),
        ]);
        recentList.appendChild(li);
      });
    }

    const jobsList = el('ul', { id: 'wa-jobs' });

    // Edit mode state (Slice 12): when set, the form is editing this job.
    let editingJob = null;

    const setStatus = (text, kind) => {
      statusEl.textContent = text || '';
      statusEl.className = 'status' + (kind ? ' ' + kind : '');
    };

    // Mirror of popup.js's renderCurrent(): refresh the top "Now
    // scheduling for" header AND the Chat ID input from the latest
    // currentChat. Used when the user switches chats in WA Web while
    // the modal is open (the broadcast listener below calls this).
    //
    // Auto-fill rule (kept inline here rather than imported - this
    // is a classic content script and popup-autofill.js is ESM):
    //   - no currentChat OR no wid  → leave input alone, show "(no
    //     wid resolved)" in the header
    //   - user has touched the input → leave input alone (but DO
    //     refresh the header text, so the user can see what chat
    //     they switched to)
    //   - input already shows this wid → no-op (avoid moving caret)
    //   - otherwise → fill the input
    //
    // This mirrors lib/popup-autofill.js's decideChatIdAutoFill().
    // If that file changes, change here too. The popup tests
    // (tests/popup.autofill.test.js) cover the rule spec; this
    // inline copy is the consumer.
    function renderCurrent() {
      const chatName = currentChat?.name || '(no chat selected)';
      const chatWid = currentChat?.wid || '';
      const hasWid = !!chatWid;
      nameEl.textContent = chatName;
      widEl.textContent = hasWid ? chatWid : '(no wid resolved - pick below or paste manually)';
      widEl.className = 'current-wid' + (hasWid ? '' : ' missing');
      if (chatIdInput.readOnly) return;
      if (!hasWid) return;
      if (chatIdUserTouched) return;
      if (chatIdInput.value === chatWid) return;
      chatIdInput.value = chatWid;
    }

    // Slice 10: filter jobs to the current chat (exact wid match). When no
    // current chat is resolved, fall back to showing everything.
    // Uses the lib/pending-filter mirror (loaded as a classic content
    // script before this one) so the rule is testable in node:test;
    // falls back to the inlined backup if the mirror never loaded
    // (e.g. cache mismatch - same pattern as the modal's WAPicker
    // fallback at the bottom of openModal).
    function jobsForView(jobs) {
      const filterApi = globalThis.__WA_PENDING_FILTER__;
      if (filterApi && typeof filterApi.applyPendingChatFilter === 'function') {
        return filterApi.applyPendingChatFilter(jobs, currentChat);
      }
      // Inlined fallback - KEEP IN SYNC with lib/pending-filter.js.
      const list = Array.isArray(jobs) ? jobs : [];
      const wid = currentChat && typeof currentChat.wid === 'string' && currentChat.wid.length > 0
        ? currentChat.wid : null;
      if (!wid) return list.slice();
      return list.filter((j) => j && j.chatId === wid);
    }

    async function refreshJobs() {
      try {
        const r = await chrome.runtime.sendMessage({ type: 'listJobs' });
        if (r && r.ok) renderJobs(r.jobs);
      } catch (e) { setStatus('SW unreachable: ' + e.message, 'error'); }
    }

    function renderJobs(jobs) {
      const visible = jobsForView(jobs);
      const hiddenCount = jobs.length - visible.length;
      jobsList.innerHTML = '';
      if (!visible.length) {
        jobsList.innerHTML = `<li class="empty">${
          hiddenCount > 0
            ? `No scheduled messages for this chat. (${hiddenCount} for other chats)`
            : 'No scheduled messages yet.'
        }</li>`;
        return;
      }
      visible.forEach((j) => {
        const when = new Date(j.at).toLocaleString();
        const meta = [
          `<span class="badge ${j.status}">${j.status}</span>`,
          ` ${when}`,
        ].join('');
        const note = j.note ? ` — ${escapeHtml(j.note)}` : '';
        const li = el('li');
        // Inline !important styles: WA Web's own stylesheet overrides our
        // stylesheet rules for buttons inside the page, which made the
        // Cancel/Delete labels invisible (text color == background).
        const btnStyle = 'background:#21262d !important; border:1px solid #30363d !important; color:#e6edf3 !important; border-radius:4px !important; padding:3px 8px !important; font-size:10px !important; cursor:pointer !important;';
        const dangerStyle = 'background:#2d1214 !important; border:1px solid #da3633 !important; color:#f85149 !important; border-radius:4px !important; padding:3px 8px !important; font-size:10px !important; cursor:pointer !important;';
        li.innerHTML = `
          <div class="meta">${meta}${j.status === 'sent' ? ` · sent ${new Date(j.sentAt || j.at).toLocaleTimeString()}` : ''}</div>
          <div class="actions">
            ${j.status === 'pending' ? `<button data-act="edit" data-id="${j.id}" style="${btnStyle}">Edit</button>` : ''}
            ${j.status === 'pending' ? `<button data-act="cancel" data-id="${j.id}" style="${btnStyle}">Cancel</button>` : ''}
            <button data-act="delete" data-id="${j.id}" style="${dangerStyle}">Delete</button>
          </div>
          <div class="text">${escapeHtml(j.text || '')}${note ? ' — ' + escapeHtml(j.note) : ''}</div>
        `;
        jobsList.appendChild(li);
      });
      if (hiddenCount > 0) {
        jobsList.appendChild(el('li', { class: 'empty', style: 'padding:6px 14px !important;' },
          [`+ ${hiddenCount} for other chats (open that chat to see them)`]));
      }
      jobsList.querySelectorAll('button[data-act]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.id;
          const act = btn.dataset.act;
          if (act === 'edit') {
            const job = jobs.find((x) => x.id === id);
            if (job) startEdit(job);
          } else if (act === 'cancel') {
            const r = await chrome.runtime.sendMessage({ type: 'cancelJob', id });
            if (r && r.ok) { setStatus('Cancelled.', 'ok'); refreshJobs(); }
          } else if (act === 'delete') {
            const r = await chrome.runtime.sendMessage({ type: 'deleteJob', id });
            if (r && r.ok) { if (editingJob && editingJob.id === id) cancelEdit(); refreshJobs(); }
          }
        });
      });
    }

    // ===== Edit mode (Slice 12) =====
    let formButtonsRow = null;   // the currently-shown button row
    let editRow = null;          // lazily-built Update/Cancel-edit row

    function startEdit(job) {
      editingJob = job;
      chatIdInput.value = job.chatId;
      chatIdInput.readOnly = true;
      chatIdInput.style.opacity = '0.55';
      // Pre-populated by edit-mode is intentional - lock auto-fill
      // out for the duration. Same pattern as popup.js startEdit().
      chatIdUserTouched = true;
      textInput.value = job.text || '';
      const d = new Date(job.at);
      atInput.value = WADate.formatInputValue(d);
      buildEditButtons();
      setStatus('Editing job — change message/time, then Update.', 'ok');
      textInput.focus();
    }

    function cancelEdit() {
      editingJob = null;
      chatIdInput.readOnly = false;
      chatIdInput.style.opacity = '';
      chatIdInput.value = '';
      // Re-arm auto-fill: input is empty and we want broadcasts to
      // fill it again. Same pattern as popup.js cancelEdit().
      chatIdUserTouched = false;
      const dt = new Date(Date.now() + 5 * 60 * 1000);
      dt.setSeconds(0, 0);
      atInput.value = WADate.formatInputValue(dt);
      buildNormalButtons();
      setStatus('');
    }

    function swapButtons(newRow) {
      if (formButtonsRow && formButtonsRow !== newRow) formButtonsRow.remove();
      const form = newRow.closest('.form');
      if (form && !form.contains(newRow)) form.appendChild(newRow);
      formButtonsRow = newRow;
    }

    function buildEditButtons() {
      if (!editRow) {
        const updateBtn = el('button', { class: 'btn btn-primary', onclick: updateJob }, ['Update']);
        const cancelBtn = el('button', { class: 'btn', onclick: cancelEdit }, ['Cancel edit']);
        editRow = el('div', { class: 'row' }, [updateBtn, cancelBtn]);
      }
      swapButtons(editRow);
    }

    function buildNormalButtons() {
      swapButtons(normalRow);
    }

    async function updateJob() {
      const text = textInput.value;
      const atVal = WADate.parseInputValue(atInput.value);
      if (!text || !atVal) { setStatus('Fill message and a valid time.', 'error'); return; }
      if (atVal.getTime() <= Date.now()) { setStatus('Send-at must be in the future.', 'error'); return; }
      try {
        const r = await chrome.runtime.sendMessage({
          type: 'updateJob', id: editingJob.id, text, at: atVal.getTime(),
        });
        if (!r || !r.ok) { setStatus(r?.error || 'update failed', 'error'); return; }
        setStatus('Updated.', 'ok');
        cancelEdit();
        refreshJobs();
      } catch (e) { setStatus('update error: ' + e.message, 'error'); }
    }

    async function schedule() {
      const chatId = chatIdInput.value.trim();
      const text = textInput.value;
      const atVal = WADate.parseInputValue(atInput.value);
      const at = atVal ? atVal.getTime() : 0;
      if (!chatId || !text || !at) { setStatus('Fill all fields.', 'error'); return; }
      if (at <= Date.now()) { setStatus('Send-at must be in the future.', 'error'); return; }
      try {
        const r = await chrome.runtime.sendMessage({
          type: 'addJob', chatId, text, at,
        });
        if (!r || !r.ok) { setStatus(r?.error || 'add failed', 'error'); return; }
        setStatus('Scheduled.', 'ok');
        textInput.value = '';
        refreshJobs();
      } catch (e) { setStatus('addJob error: ' + e.message, 'error'); }
    }

    async function sendNow() {
      const chatId = chatIdInput.value.trim();
      const text = textInput.value;
      if (!chatId || !text) { setStatus('Need chatId + text.', 'error'); return; }
      try {
        const r = await chrome.runtime.sendMessage({
          type: 'addJob', chatId, text, at: Date.now() - 1000,
        });
        if (!r || !r.ok) { setStatus(r?.error || 'enqueue failed', 'error'); return; }
        await chrome.runtime.sendMessage({ type: 'processNow' });
        setStatus('Sent.', 'ok');
        textInput.value = '';
        refreshJobs();
      } catch (e) { setStatus('send error: ' + e.message, 'error'); }
    }

    // Lock auto-fill once the user types into the Chat ID input.
    // Mirrors popup.js's `$('chatId').addEventListener('input', ...)`.
    chatIdInput.addEventListener('input', () => { chatIdUserTouched = true; });

    const scheduleBtn = el('button', { class: 'btn btn-primary', onclick: schedule }, ['Schedule']);
    const sendNowBtn = el('button', { class: 'btn', onclick: sendNow }, ['Send now']);
    const normalRow = el('div', { class: 'row' }, [scheduleBtn, sendNowBtn]);
    const closeBtn = el('button', { class: 'close', onclick: closeModal, title: 'Close' }, ['\u00d7']);

    const content = el('div', { class: 'wa-modal' }, [
      el('h1', {}, [
        el('div', {}, [el('span', { class: 'dot' }), 'WA Scheduler']),
        closeBtn,
      ]),
      el('div', { class: 'current' }, [
        el('div', { class: 'current-label' }, ['Now scheduling for']),
        nameEl,
        widEl,
      ]),
      ...(recentChats.length ? [el('div', { style: 'max-height:140px; overflow-y:auto;' }, [recentList])] : []),
      el('div', { class: 'form' }, [
        el('label', {}, ['Chat ID']),
        chatIdInput,
        el('label', {}, ['Message']),
        textInput,
        el('label', {}, ['Send at (your local time)']),
        atInput,
        normalRow,
      ]),
      statusEl,
      jobsList,
    ]);

    const backdrop = el('div', { class: 'wa-modal-back', onclick: (e) => {
      if (e.target === backdrop) closeModal();
    } }, [content]);

    modalRoot = backdrop;
    document.body.appendChild(backdrop);
    // ===== Wire up broadcast listener (Q1+Q2) =====
    // The MAIN-world watcher posts currentChat events whenever the
    // user switches chats inside WA Web. The bridge forwards them to
    // the SW, which broadcasts type:'currentChat' to every extension
    // context. Without this listener, the modal's currentChat freezes
    // at modal-open time and the pending list keeps showing the old
    // chat's jobs (the exact bug from the screenshot).
    currentChatListener = (msg) => {
      if (msg && msg.type === 'currentChat') {
        applyCurrentChat(msg.chat || null);
        renderCurrent();
      }
    };
    chrome.runtime.onMessage.addListener(currentChatListener);
    // First render uses the latest currentChat we resolved at
    // open-time. After this point, every broadcast re-renders.
    renderCurrent();
    // Datetime picker on the modal's Send-at input. If WAPicker isn't
    // loaded (cache mismatch), skip the picker rather than crash the
    // whole modal - text input still works for typing time manually.
    if (window.WAPicker) {
      try { window.WAPicker.attachPicker({ input: atInput }); }
      catch (e) { console.error('[WA Scheduler] picker attach failed:', e); }
    }
    refreshJobs();
    refreshTimer = setInterval(refreshJobs, 4000);
    textInput.focus();
  } catch (e) {
    // Any failure inside openModal ends here - log loudly so the user
    // sees it in WA Web console, and surface the error in the modal
    // status if the DOM survived.
    console.error('[WA Scheduler] openModal failed:', e);
    if (modalRoot) {
      const status = modalRoot.querySelector('.status, .wa-status');
      if (status) { status.textContent = 'Modal error: ' + e.message; status.className = 'status error'; }
    } else {
      alert('WA Scheduler: openModal failed - ' + e.message + '\nCheck WA Web console for details.');
    }
  }
}
  // ===== Boot ============================================================

  ensureStyle();
  ensureButton();

  const mo = new MutationObserver(tick);
  mo.observe(document.body, { childList: true, subtree: true });
  // also tick on a few delays - WA Web is a SPA, header may not exist yet
  setTimeout(tick, 500);
  setTimeout(tick, 2000);
  setTimeout(tick, 4000);
  setInterval(tick, 1000);
})();
})();
