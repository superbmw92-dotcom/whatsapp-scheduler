// picker.js - WA Scheduler datetime picker (shared DOM component).
//
// Used by BOTH the extension popup (popup.html script order) and the WA
// Web floating modal (content_scripts). Pure DOM + WADate globals - no
// chrome.* calls, no import/export (classic script; load order matters:
//   lib/datetime.js -> picker.js -> floating-button.js
// and popup.html loads the first two before popup.js).
//
// Interaction (settled in grilling):
// - input stays typeable; clicking it toggles the picker panel
// - calendar month view, past days greyed/unselectable
// - two-step Android-style clock: hour dial -> minute dial (5-min steps)
// - AM/PM toggle; today's past hours/mins greyed on the dial
// - Done commits formatInputValue() to the input; Cancel/Escape closes
//
// All styles scoped under .wa-picker with !important (WA Web CSS bleed).
// Exposes window.WAPicker.attachPicker.

'use strict';
// Idempotent guard: chrome.scripting.executeScript on a tab that the
// manifest already auto-injects into will run this twice. Top-level
// const declarations throw SyntaxError on re-execution, so wrap the
// whole body so it bails out after the first load.
(function () {
  if (globalThis.__WA_LOAD_PICKER__) return;
  globalThis.__WA_LOAD_PICKER__ = true;


/* global WADate */

const PICKER_STYLE_ID = 'wa-picker-style';
const MONTHS = ['January','February','March','April','May','June','July',
  'August','September','October','November','December'];

function ensureStyle(doc = document) {
  if (doc.getElementById(PICKER_STYLE_ID)) return;
  const s = doc.createElement('style');
  s.id = PICKER_STYLE_ID;
  s.textContent = `
    .wa-picker {
      position: fixed !important;
      z-index: 2147483645 !important;
      width: 300px !important;
      max-height: calc(100vh - 8px) !important;
      overflow-y: auto !important;
      background: #0d1117 !important;
      border: 1px solid #30363d !important;
      border-radius: 10px !important;
      box-shadow: 0 8px 28px rgba(0,0,0,0.5) !important;
      color: #e6edf3 !important;
      font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
      padding: 10px !important;
      box-sizing: border-box !important;
      user-select: none !important;
    }
    /* Compact mode for short viewports (e.g. the 540px popup). */
    .wa-picker.wp-compact .wp-dial { width: 150px !important; height: 150px !important; }
    .wa-picker.wp-compact .wp-dot { width: 28px !important; height: 28px !important; margin: -14px 0 0 -14px !important; font-size: 11px !important; }
    .wa-picker.wp-compact button.wp-day { height: 24px !important; font-size: 11px !important; }
    .wa-picker.wp-compact .wp-readout { font-size: 16px !important; }
    .wa-picker.wp-compact .wp-time-row { margin: 6px 0 4px !important; }
    .wa-picker * { box-sizing: border-box !important; }
    .wa-picker .wp-cal-head {
      display: flex !important; align-items: center !important; justify-content: space-between !important;
      margin-bottom: 6px !important;
    }
    .wa-picker .wp-cal-head .wp-title { font-weight: 600 !important; font-size: 13px !important; }
    .wa-picker button.wp-nav {
      background: transparent !important; border: 1px solid #30363d !important; color: #8b949e !important;
      border-radius: 6px !important; width: 26px !important; height: 24px !important; cursor: pointer !important;
      font-size: 13px !important; line-height: 1 !important;
    }
    .wa-picker button.wp-nav:hover:not(:disabled) { color: #e6edf3 !important; border-color: #e6edf3 !important; }
    .wa-picker button.wp-nav:disabled { opacity: 0.35 !important; cursor: default !important; }
    .wa-picker .wp-grid {
      display: grid !important; grid-template-columns: repeat(7, 1fr) !important; gap: 2px !important;
    }
    .wa-picker .wp-dow {
      text-align: center !important; font-size: 10px !important; color: #8b949e !important; padding: 3px 0 !important;
    }
    .wa-picker button.wp-day {
      background: transparent !important; border: none !important; color: #e6edf3 !important;
      border-radius: 6px !important; height: 30px !important; cursor: pointer !important; font: inherit !important; font-size: 12px !important;
    }
    .wa-picker button.wp-day:hover:not(:disabled):not(.wp-sel) { background: #21262d !important; }
    .wa-picker button.wp-day.wp-out { color: #484f58 !important; }
    .wa-picker button.wp-day.wp-past { color: #484f58 !important; cursor: default !important; text-decoration: line-through !important; }
    .wa-picker button.wp-day.wp-today { border: 1px solid #25d366 !important; }
    .wa-picker button.wp-day.wp-sel { background: #25d366 !important; color: #062c19 !important; font-weight: 700 !important; }
    .wa-picker .wp-time-row {
      display: flex !important; align-items: center !important; justify-content: center !important; gap: 8px !important;
      margin: 10px 0 6px !important;
    }
    .wa-picker .wp-readout {
      font-size: 20px !important; font-weight: 700 !important; font-variant-numeric: tabular-nums !important;
      letter-spacing: 1px !important;
    }
    .wa-picker .wp-readout .wp-seg {
      cursor: ns-resize !important; padding: 0 1px !important; border-radius: 4px !important;
    }
    .wa-picker .wp-readout .wp-seg:hover { background: #21262d !important; }
    .wa-picker button.wp-mer {
      background: #161b22 !important; border: 1px solid #30363d !important; color: #e6edf3 !important;
      border-radius: 6px !important; padding: 3px 10px !important; cursor: pointer !important; font: inherit !important; font-size: 12px !important; font-weight: 600 !important;
    }
    .wa-picker button.wp-mer.wp-on { background: #25d366 !important; border-color: #25d366 !important; color: #062c19 !important; }
    .wa-picker .wp-dial-wrap { display: flex !important; justify-content: center !important; margin: 4px 0 8px !important; }
    .wa-picker .wp-dial {
      position: relative !important; width: 200px !important; height: 200px !important;
      border-radius: 50% !important; background: #161b22 !important; border: 1px solid #30363d !important;
    }
    .wa-picker button.wp-dot {
      position: absolute !important; width: 34px !important; height: 34px !important; margin: -17px 0 0 -17px !important;
      border-radius: 50% !important; background: transparent !important; border: none !important;
      color: #e6edf3 !important; cursor: pointer !important; font: inherit !important; font-size: 13px !important; font-weight: 600 !important;
      display: flex !important; align-items: center !important; justify-content: center !important; padding: 0 !important;
    }
    .wa-picker button.wp-dot:hover:not(:disabled) { background: #30363d !important; }
    .wa-picker button.wp-dot.wp-sel { background: #25d366 !important; color: #062c19 !important; }
    .wa-picker button.wp-dot.wp-past { color: #484f58 !important; cursor: default !important; }
    .wa-picker .wp-dial-center {
      position: absolute !important; top: 50% !important; left: 50% !important; transform: translate(-50%, -50%) !important;
      font-size: 15px !important; font-weight: 700 !important; color: #8b949e !important;
      font-variant-numeric: tabular-nums !important; pointer-events: none !important;
    }
    /* Exact-minute sub-dial: appears while pressing a 5-min dot. */
    .wa-picker .wp-sub {
      position: absolute !important; z-index: 2 !important;
      background: #0d1117 !important; border: 1px solid #25d366 !important; border-radius: 10px !important;
      padding: 4px !important; display: flex !important; gap: 2px !important;
      box-shadow: 0 4px 16px rgba(0,0,0,0.5) !important;
    }
    .wa-picker .wp-sub button {
      width: 26px !important; height: 26px !important; border-radius: 50% !important;
      background: #161b22 !important; border: 1px solid #30363d !important; color: #e6edf3 !important;
      cursor: pointer !important; font: inherit !important; font-size: 10px !important; padding: 0 !important;
    }
    .wa-picker .wp-sub button:hover { background: #25d366 !important; color: #062c19 !important; }
    .wa-picker .wp-sub-hint {
      text-align: center !important; font-size: 9px !important; color: #25d366 !important; margin-top: 3px !important;
    }
    .wa-picker .wp-foot {
      display: flex !important; gap: 6px !important; justify-content: flex-end !important; margin-top: 6px !important;
    }
    .wa-picker .wp-foot button {
      border-radius: 6px !important; padding: 5px 12px !important; cursor: pointer !important; font: inherit !important; font-size: 12px !important;
      background: #161b22 !important; border: 1px solid #30363d !important; color: #e6edf3 !important;
    }
    .wa-picker .wp-foot button.wp-done { background: #25d366 !important; border-color: #25d366 !important; color: #062c19 !important; font-weight: 700 !important; }
    .wa-picker .wp-step-hint { text-align: center !important; font-size: 10px !important; color: #8b949e !important; margin-bottom: 2px !important; }
  `;
  doc.head.appendChild(s);
}

function buildEl(tag, attrs = {}, children = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'style') e.setAttribute('style', v);
    else if (k === 'textContent') e.textContent = v;   // NOT an attribute!
    else if (k === 'disabled') { if (v !== null && v !== undefined) e.disabled = true; }
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined) e.setAttribute(k, v);
  }
  for (const c of children) {
    if (typeof c === 'string') e.appendChild(document.createTextNode(c));
    else if (c) e.appendChild(c);
  }
  return e;
}

// Dial geometry: place 12 dots around a circle.
function dialPos(i, total = 12, radiusPct = 0.38) {
  const angle = (i / total) * 2 * Math.PI - Math.PI / 2; // start at 12 o'clock
  return {
    left: `${50 + radiusPct * 100 * Math.cos(angle)}%`,
    top: `${50 + radiusPct * 100 * Math.sin(angle)}%`,
  };
}

/**
 * attachPicker({ input, ownerDocument? }) -> { destroy, open, close }
 * The input keeps working as a typeable field; clicking it toggles panel.
 */
function attachPickerImpl({ input, ownerDocument = document }) {
  const doc = ownerDocument;
  ensureStyle(doc);

  let panel = null;
  let view = null;          // { y, m } displayed month
  let sel = null;           // { date: Date } selected datetime
  let dialStep = 'hour';    // 'hour' | 'minute'

  function selectedOrNow() {
    if (sel) return sel;
    const parsed = WADate.parseInputValue(input.value);
    if (parsed && !WADate.isPast(parsed)) return parsed;
    const d = new Date();
    d.setSeconds(0, 0);
    d.setMinutes(d.getMinutes() + 5 - (d.getMinutes() % 5));
    return d;
  }

  function open() {
    if (panel) { close(); return; }
    sel = selectedOrNow();
    view = { y: sel.getFullYear(), m: sel.getMonth() };
    dialStep = 'hour';
    panel = buildEl('div', { class: 'wa-picker' });
    renderCal();
    renderTimeRow();
    renderDial();
    renderFoot();
    // Position: prefer RIGHT of the input (side-by-side, per user request);
    // fall back to below, then above. Compact mode when vertical space is
    // tight (e.g. inside the 540px popup).
    const r = input.getBoundingClientRect();
    const compact = window.innerHeight < 640;
    if (compact) panel.classList.add('wp-compact');
    doc.body.appendChild(panel);
    // Measure AFTER mount, then clamp so the whole panel (including the
    // Done/Cancel footer) stays inside the viewport. All synchronous, so
    // there is no visible flash at the pre-clamp position.
    const pw = panel.offsetWidth;
    const ph = panel.offsetHeight;
    const spaceRight = window.innerWidth - r.right;
    const spaceBelow = window.innerHeight - r.bottom;
    const spaceAbove = r.top;
    let left, top;
    if (spaceRight >= pw + 8) {
      left = r.right + 8;
      top = r.top;
    } else if (spaceBelow >= Math.min(ph, 380) || spaceBelow >= spaceAbove) {
      left = r.left;
      top = r.bottom + 4;
    } else {
      left = r.left;
      top = r.top - ph - 4;
    }
    panel.style.left = Math.max(4, Math.min(left, window.innerWidth - pw - 4)) + 'px';
    panel.style.top = Math.max(4, Math.min(top, window.innerHeight - ph - 4)) + 'px';
    setTimeout(() => {
      doc.addEventListener('mousedown', onOutside, true);
      doc.addEventListener('keydown', onKey, true);
    }, 0);
  }

  function close() {
    if (!panel) return;
    panel.remove();
    panel = null;
    doc.removeEventListener('mousedown', onOutside, true);
    doc.removeEventListener('keydown', onKey, true);
  }

  function onOutside(e) {
    if (panel && !panel.contains(e.target) && e.target !== input) close();
  }
  function onKey(e) {
    if (e.key === 'Escape' && panel) { e.stopPropagation(); close(); }
  }

  // ---- calendar section ----
  function renderCal() {
    const old = panel.querySelector('.wp-cal');
    if (old) old.remove();
    const now = new Date();
    const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const wrap = buildEl('div', { class: 'wp-cal' });

    const canPrev = view.y > now.getFullYear() || (view.y === now.getFullYear() && view.m > now.getMonth());
    const head = buildEl('div', { class: 'wp-cal-head' }, [
      buildEl('button', {
        class: 'wp-nav', type: 'button', textContent: '<', disabled: canPrev ? null : '',
        onclick: () => { if (canPrev) { const n = WADate.addMonths(view.y, view.m, -1); view = n; renderCal(); } },
      }),
      buildEl('div', { class: 'wp-title' }, [`${MONTHS[view.m]} ${view.y}`]),
      buildEl('button', {
        class: 'wp-nav', type: 'button', textContent: '>',
        onclick: () => { const n = WADate.addMonths(view.y, view.m, 1); view = n; renderCal(); },
      }),
    ]);
    wrap.appendChild(head);

    const grid = buildEl('div', { class: 'wp-grid' });
    for (const dow of ['Su','Mo','Tu','We','Th','Fr','Sa']) {
      grid.appendChild(buildEl('div', { class: 'wp-dow' }, [dow]));
    }
    for (const cell of WADate.monthGrid(view.y, view.m)) {
      const dayStart = new Date(cell.date.getFullYear(), cell.date.getMonth(), cell.date.getDate());
      const pastDay = dayStart.getTime() < todayMid.getTime();
      const isSelected = sel && cell.date.getFullYear() === sel.getFullYear() &&
        cell.date.getMonth() === sel.getMonth() && cell.date.getDate() === sel.getDate();
      const btn = buildEl('button', {
        class: 'wp-day' +
          (cell.inMonth ? '' : ' wp-out') +
          (pastDay ? ' wp-past' : '') +
          (cell.isToday ? ' wp-today' : '') +
          (isSelected ? ' wp-sel' : ''),
        type: 'button', textContent: String(cell.date.getDate()),
        disabled: (!cell.inMonth || pastDay) ? '' : null,
        onclick: () => {
          if (!cell.inMonth || pastDay) return;
          sel = new Date(cell.date.getFullYear(), cell.date.getMonth(), cell.date.getDate(),
            sel.getHours(), sel.getMinutes());
          renderCal(); renderDial();
        },
      });
      grid.appendChild(btn);
    }
    wrap.appendChild(grid);
    // insert calendar at top (before time row)
    panel.insertBefore(wrap, panel.firstChild);
  }

  // ---- time readout + AM/PM ----
  // Readout segments (HH and MM) are wheel-adjustable: hover a segment and
  // scroll to step. Wheel on HH steps hours, on MM steps minutes (1-min
  // granularity). Past times are clamped (never scrolls into the past).
  function clampFuture(y, mo, d, h, mi) {
    const cand = new Date(y, mo, d, h, mi);
    const now2 = new Date();
    const todayStart = new Date(now2.getFullYear(), now2.getMonth(), now2.getDate());
    if (new Date(y, mo, d).getTime() > todayStart.getTime()) return cand;   // future day: no clamp
    if (new Date(y, mo, d).getTime() < todayStart.getTime()) return null;   // past day: reject
    // today: clamp to strictly after now, rounded up to the next minute
    const minOk = new Date(now2.getFullYear(), now2.getMonth(), now2.getDate(), now2.getHours(), now2.getMinutes() + 1);
    return cand.getTime() < minOk.getTime() ? minOk : cand;
  }

  function renderTimeRow() {
    const old = panel.querySelector('.wp-time-row');
    if (old) old.remove();
    const { h12, meridiem } = WADate.to12h(sel.getHours());
    const hh = buildEl('span', { class: 'wp-seg', textContent: String(h12).padStart(2, '0'), title: 'Scroll to change hour' });
    const mm = buildEl('span', { class: 'wp-seg', textContent: String(sel.getMinutes()).padStart(2, '0'), title: 'Scroll to change minute' });
    hh.addEventListener('wheel', (e) => {
      e.preventDefault();
      const dir = e.deltaY < 0 ? 1 : -1;   // scroll up = later
      let h = (sel.getHours() + dir + 24) % 24;
      // flip meridiem automatically when crossing 12
      const c = clampFuture(sel.getFullYear(), sel.getMonth(), sel.getDate(), h, sel.getMinutes());
      if (c) { sel = c; renderTimeRow(); renderDial(); }
    }, { passive: false });
    mm.addEventListener('wheel', (e) => {
      e.preventDefault();
      const dir = e.deltaY < 0 ? 1 : -1;
      const total = sel.getHours() * 60 + sel.getMinutes() + dir;
      if (total < 0 || total > 24 * 60 - 1) return;
      const c = clampFuture(sel.getFullYear(), sel.getMonth(), sel.getDate(), Math.floor(total / 60), total % 60);
      if (c) { sel = c; renderTimeRow(); renderDial(); }
    }, { passive: false });
    const row = buildEl('div', { class: 'wp-time-row' }, [
      buildEl('div', { class: 'wp-readout' }, [hh, ':', mm]),
      buildEl('button', {
        class: 'wp-mer' + (meridiem === 'PM' ? ' wp-on' : ''), type: 'button',
        textContent: meridiem,
        title: 'Toggle AM/PM',
        onclick: () => {
          const next = meridiem === 'AM' ? 'PM' : 'AM';
          sel = new Date(sel.getFullYear(), sel.getMonth(), sel.getDate(), WADate.from12h(h12, next), sel.getMinutes());
          renderTimeRow(); renderDial();
        },
      }),
    ]);
    // after calendar
    const cal = panel.querySelector('.wp-cal');
    cal.after(row);
  }

  // ---- two-step clock dial ----
  function renderDial() {
    const old = panel.querySelector('.wp-dial-wrap');
    if (old) old.remove();
    const now = new Date();
    const selDayStart = new Date(sel.getFullYear(), sel.getMonth(), sel.getDate());
    const nowDayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const isToday = selDayStart.getTime() === nowDayStart.getTime();

    const wrap = buildEl('div', { class: 'wp-dial-wrap' });
    const dial = buildEl('div', { class: 'wp-dial' });
    const hint = buildEl('div', { class: 'wp-step-hint' },
      [dialStep === 'hour' ? 'Pick hour' : 'Pick minute (5-min steps)']);

    const { h12 } = WADate.to12h(sel.getHours());
    const center = buildEl('div', { class: 'wp-dial-center' },
      [`${String(h12).padStart(2, '0')}:${String(sel.getMinutes()).padStart(2, '0')}`]);
    dial.appendChild(center);

    if (dialStep === 'hour') {
      for (let i = 0; i < 12; i++) {
        const h12opt = i === 0 ? 12 : i;              // dial shows 12,1..11
        const h24 = WADate.from12h(h12opt, WADate.to12h(sel.getHours()).meridiem);
        // A hour stays selectable until the hour is fully over (e.g. at
        // 2:50 PM you can still pick the 2 o'clock dial and then 55 mins).
        const hourEnd = new Date(sel.getFullYear(), sel.getMonth(), sel.getDate(), h24 + 1, 0);
        const pastOpt = isToday && hourEnd.getTime() <= now.getTime();
        const pos = dialPos(i);
        const isSel = h12opt === h12;
        dial.appendChild(buildEl('button', {
          class: 'wp-dot' + (isSel ? ' wp-sel' : '') + (pastOpt ? ' wp-past' : ''),
          type: 'button', textContent: String(h12opt),
          style: `left:${pos.left};top:${pos.top};`,
          disabled: pastOpt ? '' : null,
          onclick: () => {
            // Clamp minutes into the future when entering a partially-elapsed
            // hour: at 2:50 picking hour 2 must not keep :50 preselected as a
            // past minute; jump to the first still-valid 5-min slot.
            let mins = sel.getMinutes();
            if (isToday) {
              const nowMins = now.getHours() * 60 + now.getMinutes();
              if (h24 * 60 <= nowMins) {
                mins = Math.ceil((nowMins - h24 * 60 + 1) / 5) * 5;
                if (mins > 55) mins = 55;
              }
            }
            sel = new Date(sel.getFullYear(), sel.getMonth(), sel.getDate(), h24, mins);
            dialStep = 'minute';
            renderTimeRow(); renderDial();
          },
        }));
      }
    } else {
      const opts = WADate.minuteOptions(5);
      for (let i = 0; i < 12; i++) {
        const min = opts[i];
        const optTime = new Date(sel.getFullYear(), sel.getMonth(), sel.getDate(), sel.getHours(), min);
        const pastOpt = isToday && optTime.getTime() <= now.getTime();
        const pos = dialPos(i);
        const isSel = min === sel.getMinutes();
        const dot = buildEl('button', {
          class: 'wp-dot' + (isSel ? ' wp-sel' : '') + (pastOpt ? ' wp-past' : ''),
          type: 'button',
          textContent: String(min).padStart(2, '0'),
          style: `left:${pos.left};top:${pos.top};`,
          disabled: pastOpt ? '' : null,
          // Hover hint: wheel over a 5-min dot fine-tunes ±1 min.
          title: pastOpt ? '' : 'Click to pick · scroll to fine-tune (±1 min)',
        });
        // Single click = pick the 5-min slot (fast path).
        dot.addEventListener('click', () => {
          sel = new Date(sel.getFullYear(), sel.getMonth(), sel.getDate(), sel.getHours(), min);
          renderTimeRow(); renderDial();
        });
        // Wheel over a dot = fine-tune minutes in 1-min steps, continuing
        // across slot boundaries (10 -> 11 -> 12...). Clamped to future.
        dot.addEventListener('wheel', (e) => {
          if (pastOpt) return;
          e.preventDefault();
          e.stopPropagation();
          const dir = e.deltaY < 0 ? 1 : -1;   // scroll up = later
          const total = sel.getHours() * 60 + dir * 1 + min;
          // start from the hovered slot, not from the current selection
          const h = Math.floor(total / 60);
          const m = ((total % 60) + 60) % 60;
          const c = clampFuture(sel.getFullYear(), sel.getMonth(), sel.getDate(), h, m);
          if (c) { sel = c; renderTimeRow(); renderDial(); }
        }, { passive: false });
        dial.appendChild(dot);
      }
    }
    wrap.appendChild(hint);
    wrap.appendChild(dial);
    // clicking the center readout goes back to hour step
    center.addEventListener('click', () => { dialStep = 'hour'; renderDial(); });
    panel.appendChild(wrap);
  }

  // ---- footer ----
  function renderFoot() {
    const old = panel.querySelector('.wp-foot');
    if (old) old.remove();
    const foot = buildEl('div', { class: 'wp-foot' }, [
      buildEl('button', { type: 'button', textContent: 'Cancel', onclick: () => close() }),
      buildEl('button', {
        class: 'wp-done', type: 'button', textContent: 'Done',
        onclick: () => {
          input.value = WADate.formatInputValue(sel);
          input.dispatchEvent(new Event('change', { bubbles: true }));
          close();
        },
      }),
    ]);
    panel.appendChild(foot);
  }

  input.addEventListener('click', open);
  input.readOnly = false;

  return {
    open, close,
    destroy() { close(); },
  };
}

window.WAPicker = { attachPicker: attachPickerImpl };
})();
