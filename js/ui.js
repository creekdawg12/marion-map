// Bottom sheet, full-screen panels, toasts and small dialogs
import { $, h, esc } from './util.js';

// ---------- Bottom sheet ----------
const sheetEl = $('#sheet');
const sheetBody = $('.sheet-body', sheetEl);
let onSheetClose = null;

export const sheet = {
  open(content, { onClose = null, tall = false, compact = false } = {}) {
    const prev = onSheetClose;
    onSheetClose = null;
    if (prev) prev();
    sheetBody.replaceChildren(typeof content === 'string' ? h(content) : content);
    sheetBody.scrollTop = 0;
    sheetEl.classList.toggle('tall', tall);
    sheetEl.classList.toggle('compact', compact && !tall);
    sheetEl.hidden = false;
    sheetEl.style.transform = '';
    requestAnimationFrame(() => sheetEl.classList.add('open'));
    document.body.classList.add('sheet-open');
    onSheetClose = onClose;
    $$close(sheetBody).forEach((b) => b.addEventListener('click', () => sheet.close()));
  },
  close() {
    if (sheetEl.hidden) return;
    sheetEl.classList.remove('open');
    document.body.classList.remove('sheet-open');
    const cb = onSheetClose;
    onSheetClose = null;
    setTimeout(() => { if (!sheetEl.classList.contains('open')) { sheetEl.hidden = true; sheetBody.replaceChildren(); } }, 220);
    if (cb) cb();
  },
  isOpen: () => !sheetEl.hidden && sheetEl.classList.contains('open'),
  body: sheetBody,
};
const $$close = (root) => [...root.querySelectorAll('.js-close')];

// Swipe down to dismiss
(() => {
  let y0 = null, dy = 0, dragging = false;
  sheetEl.addEventListener('touchstart', (e) => {
    const onGrip = e.target.closest('.sheet-grip, .sheet-head');
    if (!onGrip && sheetBody.scrollTop > 0) return;
    if (e.target.closest('input, textarea, select, .no-drag')) return;
    y0 = e.touches[0].clientY; dy = 0; dragging = !!onGrip;
  }, { passive: true });
  sheetEl.addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    dy = e.touches[0].clientY - y0;
    if (!dragging && dy > 8 && sheetBody.scrollTop <= 0) dragging = true;
    if (dragging && dy > 0) sheetEl.style.transform = `translateY(${dy}px)`;
  }, { passive: true });
  const end = () => {
    if (y0 == null) return;
    if (dragging && dy > 90) sheet.close();
    sheetEl.style.transform = '';
    y0 = null; dragging = false;
  };
  sheetEl.addEventListener('touchend', end);
  sheetEl.addEventListener('touchcancel', end);
})();

// ---------- Full-screen panel ----------
const panelEl = $('#panel');
let onPanelClose = null;
export const panel = {
  open(content, { onClose = null } = {}) {
    panelEl.replaceChildren(typeof content === 'string' ? h(content) : content);
    panelEl.hidden = false;
    requestAnimationFrame(() => panelEl.classList.add('open'));
    onPanelClose = onClose;
    $$close(panelEl).forEach((b) => b.addEventListener('click', () => panel.close()));
  },
  close() {
    if (panelEl.hidden) return;
    panelEl.classList.remove('open');
    const cb = onPanelClose;
    onPanelClose = null;
    setTimeout(() => { if (!panelEl.classList.contains('open')) { panelEl.hidden = true; panelEl.replaceChildren(); } }, 200);
    if (cb) cb();
  },
  isOpen: () => !panelEl.hidden,
};

// ---------- Toast ----------
const toastEl = $('#toast');
let toastTimer;
export function toast(msg, ms = 2400) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  requestAnimationFrame(() => toastEl.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('show');
    setTimeout(() => { toastEl.hidden = true; }, 250);
  }, ms);
}

// ---------- Dialogs ----------
function dialog(inner) {
  return new Promise((resolve) => {
    const wrap = h(`<div class="modal"><div class="modal-card">${inner}</div></div>`);
    document.body.appendChild(wrap);
    requestAnimationFrame(() => wrap.classList.add('open'));
    const done = (v) => { wrap.classList.remove('open'); setTimeout(() => wrap.remove(), 180); resolve(v); };
    wrap.addEventListener('click', (e) => { if (e.target === wrap) done(null); });
    wrap._done = done;
    const input = $('input', wrap);
    if (input) setTimeout(() => { input.focus(); input.select(); }, 60);
    wrap.querySelector('.js-cancel')?.addEventListener('click', () => done(null));
    wrap.querySelector('.js-ok')?.addEventListener('click', () => done(input ? input.value : true));
    wrap.querySelector('form')?.addEventListener('submit', (e) => { e.preventDefault(); done(input ? input.value : true); });
  });
}

export function confirmBox(message, okText = 'OK', danger = false) {
  return dialog(`<p class="modal-msg">${esc(message)}</p>
    <div class="modal-btns"><button class="btn js-cancel">Cancel</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'} js-ok">${esc(okText)}</button></div>`).then(Boolean);
}

export function promptBox(title, value = '', okText = 'Save') {
  return dialog(`<form><p class="modal-msg">${esc(title)}</p><input class="field" value="${esc(value)}" maxlength="80">
    <div class="modal-btns"><button type="button" class="btn js-cancel">Cancel</button><button type="submit" class="btn btn-primary">${esc(okText)}</button></div></form>`);
}

// ---------- Busy indicator ----------
const busyEl = $('#busy');
export function busy(text) {
  if (text == null) { busyEl.hidden = true; return; }
  busyEl.hidden = false;
  $('.busy-text', busyEl).textContent = text;
}
