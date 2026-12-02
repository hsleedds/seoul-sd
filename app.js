import { GROUP_NAME, firebaseConfig, VAPID_KEY } from './firebase-config.js';
import { ICON } from './icons.js';
import { parseKakao } from './kakao.js';
import { readZip, isZip } from './unzip.js';
import { readTakenAt } from './util.js';
import { makeZip } from './zip.js';

const DEMO = !firebaseConfig;
const app = document.getElementById('app');

let api = null;
let me = null;
let shell = null;
let deferredPrompt = null;
const _t = new Date();
const state = { view: 'chat', messages: [], members: [], folders: [], openFolder: null, photos: [], events: [],
  cal: { y: _t.getFullYear(), m: _t.getMonth(), sel: null }, msgLimit: 300 };
const subs = { me: null, messages: null, members: null, folders: null, photos: null, events: null, notice: null, ledger: null };
const chat = { replyTo: null, notice: null, previews: new Map(), searchCache: null };
let authUser = null;
const DEFAULT_PW = '000000';
const MAX_PHOTOS = 40; // 한 번에 올릴 수 있는 사진 수
function limitFiles(files) {
  if (files.length <= MAX_PHOTOS) return files;
  ask(`한 번에 ${MAX_PHOTOS}장까지 올릴 수 있습니다.\n고르신 ${files.length}장 중 앞의 ${MAX_PHOTOS}장만 올립니다. 나머지는 한 번 더 올려 주세요.`);
  return files.slice(0, MAX_PHOTOS);
}

/* ───────── 작은 도우미 ───────── */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}
function ic(name, cls = 'ic') { const s = h('span', { class: cls }); s.innerHTML = ICON[name]; return s; }
function unsub(k) { if (subs[k]) { subs[k](); subs[k] = null; } }
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isTouch = () => matchMedia('(pointer: coarse)').matches;

function fmtPhone(v) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 11);
  if (d.length < 4) return d;
  if (d.length < 8) return d.slice(0, 3) + '-' + d.slice(3);
  if (d.length === 10) return d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
  return d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7);
}
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const fmtDay = (d) => `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 ${WD[d.getDay()]}요일`;
function fmtTime(d) { const hh = d.getHours(), mm = String(d.getMinutes()).padStart(2, '0'); return `${hh < 12 ? '오전' : '오후'} ${hh % 12 || 12}:${mm}`; }
function fmtDate(ms) {
  if (!ms) return '';
  const d = new Date(ms), n = new Date();
  return (d.getFullYear() === n.getFullYear() ? '' : `${d.getFullYear()}년 `) + `${d.getMonth() + 1}월 ${d.getDate()}일`;
}
const PALETTE = ['#2463b8', '#b07a3c', '#3f8a6e', '#8a4f7d', '#c0564a', '#4d6a8f', '#7a6a3a'];
function avatar(u, size = '') {
  const name = (u && u.name) || '?';
  if (u && u.photo) return h('div', { class: 'av ph ' + size }, h('img', { src: u.photo, alt: '' }));
  let x = 0; for (const c of name) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return h('div', { class: 'av ' + size, style: `background:${PALETTE[x % PALETTE.length]}` }, name.slice(-2));
}
const memberById = (id) => state.members.find((u) => u.id === id);
function fmtSize(n) { if (!n) return ''; if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + 'KB'; return (n / 1024 / 1024).toFixed(1) + 'MB'; }
// 카톡에서 가져온 메시지는 원래 보낸 사람(fromUid)을 작성자로 봄
const authorOf = (m) => (m.imported ? (m.fromUid || 'kakao:' + (m.kakaoName || m.name)) : m.uid);
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parseYmd = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
function fmtBirth(b) { if (!b) return ''; const [, m, d] = b.split('-').map(Number); return `생일 ${m}월 ${d}일`; }
function fmtHM(t) { const [hh, mm] = t.split(':').map(Number); return `${hh < 12 ? '오전' : '오후'} ${hh % 12 || 12}:${String(mm).padStart(2, '0')}`; }
function errMsg(e) {
  const c = e?.code || '';
  const bad = '번호 또는 비밀번호가 맞지 않습니다';
  const map = {
    'auth/invalid-credential': bad, 'auth/invalid-login-credentials': bad, 'auth/wrong-password': bad, 'auth/user-not-found': bad,
    'auth/email-already-in-use': '이미 등록된 번호입니다',
    'auth/weak-password': '비밀번호는 6자 이상이어야 합니다',
    'auth/too-many-requests': '시도가 너무 많습니다. 잠시 후 다시 해 주세요',
    'auth/network-request-failed': '인터넷 연결을 확인해 주세요',
    'auth/requires-recent-login': '다시 로그인한 뒤 시도해 주세요',
    'permission-denied': '권한이 없습니다', 'storage/unauthorized': '권한이 없습니다',
  };
  return map[c] || (e?.message && !c ? e.message : `오류가 발생했습니다 (${c || '알 수 없음'})`);
}
function toast(msg) {
  document.querySelector('.toast')?.remove();
  const t = h('div', { class: 'toast' }, msg);
  document.body.append(t);
  setTimeout(() => t.classList.add('out'), 2200);
  setTimeout(() => t.remove(), 2600);
}
function onLongPress(el, cb) {
  let timer = null, fired = 0, sx = 0, sy = 0;
  const fire = (e) => { if (Date.now() - fired < 900) return; fired = Date.now(); navigator.vibrate?.(12); cb(e); };
  const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
  el.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; timer = setTimeout(() => { timer = null; fire(e); }, 500); }, { passive: true });
  el.addEventListener('touchmove', (e) => { const t = e.touches[0]; if (Math.abs(t.clientX - sx) > 8 || Math.abs(t.clientY - sy) > 8) cancel(); }, { passive: true });
  el.addEventListener('touchend', cancel);
  el.addEventListener('touchcancel', cancel);
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); cancel(); fire(e); });
}

// 두 번 톡톡 누르기(더블탭). single은 한 번 누름(사진 크게 보기 등) — 두 번 누를 때는 실행하지 않음
function onDoubleTap(el, cb, single) {
  let last = 0, timer = null;
  el.addEventListener('click', (e) => {
    const now = Date.now();
    if (now - last < 320) { clearTimeout(timer); last = 0; e.preventDefault(); cb(e); return; }
    last = now;
    if (single) { timer = setTimeout(() => single(e), 320); }
  });
  el.addEventListener('dblclick', (e) => e.preventDefault());
}

// 올리는 동안 화면 자동 꺼짐 막기 (Screen Wake Lock). 지원 안 되는 폰은 안내만 표시
let wakeLock = null, wakeCount = 0;
async function keepAwake(on) {
  wakeCount = Math.max(0, wakeCount + (on ? 1 : -1));
  try {
    if (wakeCount && !wakeLock && navigator.wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!wakeCount && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) { /* 저전력 모드 등으로 거절되면 안내만 */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && wakeCount && !wakeLock) { wakeCount--; keepAwake(true); } });
const AWAKE_NOTE = '화면을 끄거나 다른 앱으로 넘어가면 올리기가 멈춥니다. 다 올라갈 때까지 이 화면을 켜 두세요.';
async function whileUploading(fn) {
  await keepAwake(true);
  const note = h('div', { class: 'awake-note' }, navigator.wakeLock ? '📤 올리는 중에는 화면이 자동으로 꺼지지 않습니다. 다른 앱으로 넘어가지 마세요.' : '📤 ' + AWAKE_NOTE);
  document.body.append(note);
  try { return await fn(); } finally { note.remove(); keepAwake(false); }
}

/* ───────── 팝업 ───────── */
function sheet(title, actions, top) {
  const close = () => ov.remove();
  const ov = h('div', { class: 'overlay bottom', onclick: (e) => { if (e.target === ov) close(); } },
    h('div', { class: 'sheet' },
      title ? h('div', { class: 'sheet-title' }, title) : null,
      top ? top(close) : null,
      ...actions.filter(Boolean).map((a) => h('button', { class: 'sheet-btn' + (a.danger ? ' danger' : ''), onclick: () => { close(); a.run(); } }, a.label)),
      h('button', { class: 'sheet-btn cancel', onclick: close }, '취소')));
  document.body.append(ov);
}
function dialog(title, fields, okLabel = '확인') {
  return new Promise((resolve) => {
    const inputs = fields.map((f) => h('input', { class: 'field light', type: f.type || 'text', placeholder: f.placeholder || '', value: f.value || '', maxlength: f.max || 40, autocomplete: f.autocomplete || 'off' }));
    const rows = fields.map((f, i) => [f.label ? h('label', { class: 'dl' }, f.label) : null, inputs[i]]);
    const err = h('div', { class: 'err dark' });
    const close = (v) => { ov.remove(); resolve(v); };
    const ov = h('div', { class: 'overlay', onclick: (e) => { if (e.target === ov) close(null); } },
      h('form', {
        class: 'dialog', onsubmit: (e) => {
          e.preventDefault();
          const vals = inputs.map((i) => i.value.trim());
          for (let i = 0; i < fields.length; i++) { const msg = fields[i].check?.(vals[i], vals); if (msg) { err.textContent = msg; return; } }
          close(vals);
        },
      }, h('h3', {}, title), ...rows.flat(), err,
      h('div', { class: 'dlg-act' }, h('button', { type: 'button', class: 'btn-ghost', onclick: () => close(null) }, '취소'), h('button', { type: 'submit', class: 'btn-sm' }, okLabel))));
    document.body.append(ov);
    if (fields[0] && !fields[0].noFocus) setTimeout(() => inputs[0]?.focus(), 60);
  });
}
const need = (msg) => (v) => (v ? '' : msg);
function ask(message, okLabel = '확인') {
  return new Promise((resolve) => {
    const close = (v) => { ov.remove(); resolve(v); };
    const ov = h('div', { class: 'overlay', onclick: (e) => { if (e.target === ov) close(false); } },
      h('div', { class: 'dialog' }, h('p', { class: 'dlg-msg' }, message),
        h('div', { class: 'dlg-act' }, h('button', { class: 'btn-ghost', onclick: () => close(false) }, '취소'),
          h('button', { class: 'btn-sm' + (okLabel === '확인' ? '' : ' danger'), onclick: () => close(true) }, okLabel))));
    document.body.append(ov);
  });
}

/* ───────── 사진 보기 ───────── */
function openViewer(items, index, opts = {}) {
  items = items.slice();
  let i = index;
  const img = h('img', { class: 'lb-img', alt: '' });
  const counter = h('div', { class: 'lb-count' });
  const meta = h('div', { class: 'lb-meta' });
  const prev = h('button', { class: 'lb-nav l', 'aria-label': '이전', onclick: (e) => { e.stopPropagation(); go(-1); } }, ic('left'));
  const next = h('button', { class: 'lb-nav r', 'aria-label': '다음', onclick: (e) => { e.stopPropagation(); go(1); } }, ic('right'));
  const del = opts.onDelete ? h('button', {
    class: 'lb-btn', 'aria-label': '삭제', onclick: async () => {
      if (!(await ask('이 사진을 삭제할까요?', '삭제'))) return;
      const it = items[i];
      try { await opts.onDelete(it); } catch (e) { toast(errMsg(e)); return; }
      items.splice(i, 1);
      if (!items.length) return close();
      i = Math.min(i, items.length - 1); show();
    },
  }, ic('trash')) : null;
  const openBtn = h('a', { class: 'lb-btn', 'aria-label': '원본 보기', target: '_blank', rel: 'noopener' }, ic('open'));
  const ov = h('div', { class: 'lightbox' },
    h('div', { class: 'lb-top' }, h('button', { class: 'lb-btn', 'aria-label': '닫기', onclick: () => close() }, ic('close')), counter, h('div', { class: 'lb-tools' }, openBtn, del)),
    h('div', { class: 'lb-stage' }, img, prev, next),
    h('div', { class: 'lb-bottom' }, meta, h('div', { class: 'lb-hint' }, isIOS() ? '사진을 길게 누르면 저장할 수 있습니다' : '')));
  function show() {
    const it = items[i];
    img.src = it.url;
    openBtn.href = it.url;
    counter.textContent = items.length > 1 ? `${i + 1} / ${items.length}` : '';
    meta.textContent = [it.name, fmtDate(it.createdAt)].filter(Boolean).join(' · ');
    if (del) del.style.display = opts.canDelete?.(it) ? '' : 'none';
    prev.style.visibility = i > 0 ? 'visible' : 'hidden';
    next.style.visibility = i < items.length - 1 ? 'visible' : 'hidden';
  }
  function go(d) { const n = i + d; if (n >= 0 && n < items.length) { i = n; show(); } }
  function close() { ov.remove(); document.removeEventListener('keydown', key); }
  function key(e) { if (e.key === 'Escape') close(); if (e.key === 'ArrowLeft') go(-1); if (e.key === 'ArrowRight') go(1); }
  let sx = null, sy = 0;
  ov.addEventListener('touchstart', (e) => { if (e.touches.length === 1) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; } else sx = null; }, { passive: true });
  ov.addEventListener('touchend', (e) => {
    if (sx == null) return;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
    else if (dy > 90 && Math.abs(dy) > Math.abs(dx)) close();
    sx = null;
  });
  document.addEventListener('keydown', key);
  document.body.append(ov);
  show();
}

/* ───────── 화면 크기 (아이폰 키보드 대응) ───────── */
// 갤럭시(크롬)는 키보드가 뜨면 화면 자체가 줄어들고(innerHeight), 아이폰은 보이는 영역(visualViewport)만 줄어듦
let fullH = 0, lastW = 0;
function fitViewport() {
  const vv = window.visualViewport;
  if (window.innerWidth !== lastW) { lastW = window.innerWidth; fullH = 0; if (typeof getZoom === 'function') applyZoom(getZoom()); } // 회전·폴더 펼침
  const ios = isIOS();
  const hgt = ios && vv ? vv.height : window.innerHeight;
  fullH = Math.max(fullH, window.innerHeight, vv ? vv.height : 0);
  document.documentElement.style.setProperty('--app-h', hgt + 'px');
  const kb = ios && vv ? window.innerHeight - vv.height > 140 : fullH - hgt > 140;
  document.body.classList.toggle('kb', kb);
  if (window.scrollX || window.scrollY || (vv && (vv.offsetTop || vv.offsetLeft))) window.scrollTo(0, 0);
}

/* ───────── 글씨 크기 ───────── */
const ZOOMS = [['보통', 1.15], ['크게', 1.35], ['아주 크게', 1.6], ['최대', 1.9]];
function getZoom() { try { const z = parseFloat(localStorage.getItem('sd_zoom2')); if (z) return z; } catch (e) { /* 저장 불가 */ } return 1.35; }
// 화면 전체 확대는 폭이 허락하는 만큼만(좁은 폰에서 버튼이 찌그러지지 않게), 나머지는 글자만 더 키움
function applyZoom(z) {
  const page = Math.max(1, Math.min(z, window.innerWidth / 340));
  document.documentElement.style.setProperty('--z', String(page));
  document.documentElement.style.setProperty('--tz', String(z / page));
  document.documentElement.style.zoom = String(page);
  try { localStorage.setItem('sd_zoom2', String(z)); } catch (e) { /* 저장 불가 */ }
}

/* ───────── 시작 ───────── */
async function boot() {
  document.title = GROUP_NAME;
  applyZoom(getZoom());
  fitViewport();
  window.visualViewport?.addEventListener('resize', fitViewport);
  window.visualViewport?.addEventListener('scroll', fitViewport);
  window.addEventListener('resize', fitViewport);
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; if (state.view === 'members' && shell) renderView(); });
  document.addEventListener('visibilitychange', () => { updateBadges(); if (shell) markRead(); });
  renderSplash();
  try {
    const mod = DEMO ? await import('./api-demo.js') : await import('./api-firebase.js');
    api = await mod.createApi(firebaseConfig);
  } catch (e) {
    console.error(e);
    renderMessage('연결할 수 없습니다', '인터넷 연결을 확인한 뒤 새로고침해 주세요.', h('button', { class: 'btn-auth', onclick: () => location.reload() }, '새로고침'));
    return;
  }
  api.onAuth((user) => {
    Object.keys(subs).forEach(unsub);
    shell = null; me = null; authUser = user; state.view = 'chat'; state.openFolder = null;
    if (!user) { renderAuth(); return; }
    renderSplash();
    subs.me = api.watchMe(user.uid, (profile) => { me = profile; route(); });
  });
  if ('serviceWorker' in navigator && location.protocol === 'https:' && !DEMO) navigator.serviceWorker.register('sw.js').catch(() => {});
}

function route() {
  if (me && me.__error) {
    stopData();
    const code = me.__error; me = null;
    renderMessage('서버에 연결할 수 없습니다', `잠시 후 다시 시도해 주세요. 계속되면 관리자에게 이 문구를 알려 주세요: ${code}`,
      h('button', { class: 'btn-auth', onclick: () => location.reload() }, '다시 시도'), logoutBtn());
    return;
  }
  if (!me) { stopData(); renderSetup(); return; }
  if (me.status !== 'approved') { stopData(); renderMessage('입장할 수 없습니다', '모임 멤버로 등록되어 있지 않습니다. 관리자에게 문의해 주세요.', logoutBtn()); return; }
  if (me.mustChangePw) { stopData(); renderFirstPw(); return; }
  if (!shell) { startData(); renderShell(); }
  else { updateBadges(); if (state.view === 'members' || state.view === 'calendar') renderView(); }
}
function subscribeMessages() {
  unsub('messages');
  subs.messages = api.watchMessages((list) => { state.messages = list; chat.searchCache = null; if (shell && state.view === 'chat') renderMessages(); updateBadges(); }, state.msgLimit);
}
function loadOlder() {
  const list = document.getElementById('msgs');
  if (list) list.dataset.anchor = String(list.scrollHeight - list.scrollTop);
  state.msgLimit += 300;
  subscribeMessages();
}
function stopData() { shell = null; ['messages', 'members', 'folders', 'photos', 'events', 'notice', 'ledger'].forEach(unsub); }
function startData() {
  subscribeMessages();
  subs.members = api.watchMembers((list) => {
    state.members = list;
    checkBirthdays();
    if (!shell) return;
    if (state.view === 'members' || state.view === 'calendar') renderView();
    else if (state.view === 'chat') renderMessages();
  });
  subs.notice = api.watchNotice((n) => { chat.notice = n; renderNotice(); });
  subs.ledger = api.watchLedger((start, list) => { state.ledgerStart = start; state.ledger = list; if (shell && state.view === 'money') renderView(); });
  subs.events = api.watchEvents((list) => { state.events = list; if (shell && state.view === 'calendar') renderView(); });
  subs.folders = api.watchFolders((list) => {
    state.folders = list;
    if (!shell || state.view !== 'photos') return;
    if (state.openFolder) {
      const f = list.find((x) => x.id === state.openFolder.id);
      if (!f) closeFolder(); else { state.openFolder = f; updateFolderHeader(); }
    } else renderView();
  });
}

/* ───────── 로그인 · 처음 설정 ───────── */
function brandBlock(sub) {
  return h('div', { class: 'auth-brand' }, h('img', { class: 'logo', src: 'icons/logo-256.png', alt: 'SD' }), h('h1', {}, GROUP_NAME), sub ? h('p', {}, sub) : null);
}
function renderSplash() { app.innerHTML = ''; app.append(h('div', { class: 'auth' }, brandBlock(''), h('div', { class: 'spinner' }))); }
function renderMessage(title, body, ...extra) {
  app.innerHTML = '';
  app.append(h('div', { class: 'auth' }, brandBlock(''), h('div', { class: 'notice' }, h('h2', {}, title), h('p', {}, body)), ...extra));
}
function logoutBtn() { return h('button', { class: 'btn-text', onclick: () => api.signOut() }, '로그아웃'); }
function renderAuth() {
  app.innerHTML = '';
  const err = h('div', { class: 'err' });
  let saved = ''; try { saved = localStorage.getItem('sd_phone') || ''; } catch (e) { /* 저장 불가 */ }
  const phone = h('input', { class: 'field', name: 'username', placeholder: '010-0000-0000', inputmode: 'numeric', autocomplete: 'username', maxlength: 13, value: fmtPhone(saved) });
  phone.addEventListener('input', () => { phone.value = fmtPhone(phone.value); });
  const pw = h('input', { class: 'field', type: 'password', name: 'password', placeholder: '비밀번호', autocomplete: 'current-password', inputmode: 'text' });
  const btn = h('button', { class: 'btn-auth', type: 'submit' }, '로그인');
  const form = h('form', {
    class: 'auth-form', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      const digits = phone.value.replace(/\D/g, '');
      if (!/^01\d{8,9}$/.test(digits)) { err.textContent = '휴대전화 번호를 정확히 입력해 주세요'; return; }
      if (!pw.value) { err.textContent = '비밀번호를 입력해 주세요'; return; }
      btn.disabled = true; btn.textContent = '로그인하는 중…';
      try { await api.signIn(digits, pw.value); try { localStorage.setItem('sd_phone', digits); } catch (e2) { /* 저장 불가 */ } } catch (ex) { err.textContent = errMsg(ex); btn.disabled = false; btn.textContent = '로그인'; }
    },
  },
  h('label', {}, '휴대전화 번호'), phone,
  h('label', {}, '비밀번호'), pw,
  err, btn,
  h('p', { class: 'auth-foot' }, `처음 로그인하실 때 비밀번호는 ${DEFAULT_PW}입니다.`, h('br'), '비밀번호를 잊으셨다면 관리자에게 문의해 주세요.'));
  app.append(h('div', { class: 'auth' },
    brandBlock('회원 전용 공간입니다'),
    DEMO ? h('div', { class: 'demo-note' }, '미리보기 모드 · 아무 번호나 넣으면 관리자로 들어갑니다. 새로 등록한 회원의 번호와 000000을 넣으면 그 회원으로 들어갑니다.') : null,
    form));
}
// 처음 한 번: 관리자 본인 정보 등록 (Firebase 보안 규칙에 적힌 관리자 번호만 성공)
function renderSetup() {
  app.innerHTML = '';
  const err = h('div', { class: 'err' });
  const name = h('input', { class: 'field', placeholder: '이름', maxlength: 20 });
  const birth = h('input', { class: 'field', type: 'date' });
  const btn = h('button', { class: 'btn-auth', type: 'submit' }, '시작하기');
  app.append(h('div', { class: 'auth' }, brandBlock(''),
    h('div', { class: 'notice slim' }, h('h2', {}, '처음 설정'), h('p', {}, `${fmtPhone(authUser?.phone)} · 관리자 정보를 입력해 주세요.`)),
    h('form', {
      class: 'auth-form', novalidate: true, onsubmit: async (e) => {
        e.preventDefault();
        if (!name.value.trim()) { err.textContent = '이름을 입력해 주세요'; return; }
        btn.disabled = true;
        try { await api.setupAdmin(name.value.trim(), birth.value); }
        catch (ex) { console.error(ex); renderMessage('등록되지 않은 번호입니다', '관리자에게 회원 등록을 요청해 주세요.', logoutBtn()); }
      },
    }, h('label', {}, '이름'), name, h('label', {}, '생년월일'), birth, err, btn),
    logoutBtn()));
}
function renderFirstPw() {
  app.innerHTML = '';
  const err = h('div', { class: 'err' });
  const p1 = h('input', { class: 'field', type: 'password', placeholder: '6자 이상', autocomplete: 'new-password' });
  const p2 = h('input', { class: 'field', type: 'password', placeholder: '한 번 더 입력', autocomplete: 'new-password' });
  const label = '비밀번호 바꾸고 시작하기';
  const btn = h('button', { class: 'btn-auth', type: 'submit' }, label);
  const form = h('form', {
    class: 'auth-form', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      if (p1.value.length < 6) { err.textContent = '비밀번호는 6자 이상이어야 합니다'; return; }
      if (p1.value === DEFAULT_PW) { err.textContent = '처음 비밀번호와 다른 비밀번호로 정해 주세요'; return; }
      if (p1.value !== p2.value) { err.textContent = '비밀번호가 서로 다릅니다'; return; }
      btn.disabled = true; btn.textContent = '바꾸는 중…';
      try { await api.changePassword(DEFAULT_PW, p1.value); toast('비밀번호를 바꿨습니다'); }
      catch (ex) { err.textContent = errMsg(ex); btn.disabled = false; btn.textContent = label; }
    },
  }, h('label', {}, '새 비밀번호'), p1, h('label', {}, '새 비밀번호 확인'), p2, err, btn);
  app.append(h('div', { class: 'auth' }, brandBlock(''),
    h('div', { class: 'notice slim' }, h('h2', {}, `${me.name} 님, 환영합니다`), h('p', {}, `처음 비밀번호(${DEFAULT_PW})를 본인만 아는 비밀번호로 바꿔 주세요.`)),
    form, logoutBtn()));
}

/* ───────── 메인 틀 ───────── */
const TABS = [['chat', '채팅', 'chat'], ['calendar', '일정', 'calendar'], ['photos', '사진첩', 'photo'], ['money', '회비', 'won'], ['members', '멤버', 'people']];
function renderShell() {
  app.innerHTML = '';
  const header = h('header', { class: 'top' },
    h('div', { class: 'brand' }, h('img', { class: 'mono', src: 'icons/logo-256.png', alt: '' }), h('div', { class: 'brand-name' }, GROUP_NAME)),
    h('div', { class: 'top-act' }, DEMO ? h('span', { class: 'demo-chip' }, '미리보기') : null,
      h('button', { class: 'icon-btn light', 'aria-label': '대화 검색', onclick: openSearch }, ic('search'))));
  const main = h('main', { id: 'view' });
  const nav = h('nav', { class: 'tabs' }, ...TABS.map(([k, label, icon]) =>
    h('button', { class: 'tab', 'data-k': k, onclick: () => setView(k) }, h('span', { class: 'tab-ic' }, ic(icon), h('span', { class: 'badge', 'data-badge': k })), h('span', { class: 'tab-label' }, label))));
  app.append(h('div', { class: 'shell' }, header, main, nav));
  shell = { header, main, nav };
  setView(state.view, true);
}
function setView(v, force) {
  if (!force && state.view === v) {
    if (v === 'photos' && state.openFolder) closeFolder();
    return;
  }
  if (state.view !== v) { unsub('photos'); state.openFolder = null; }
  state.view = v;
  shell.nav.querySelectorAll('.tab').forEach((b) => b.classList.toggle('on', b.dataset.k === v));
  renderView();
  updateBadges();
}
function renderView() {
  const m = shell.main;
  m.innerHTML = '';
  m.className = 'view-' + state.view;
  if (state.view === 'chat') renderChat(m);
  else if (state.view === 'calendar') renderCalendar(m);
  else if (state.view === 'money') renderLedger(m);
  else if (state.view === 'photos') (state.openFolder ? renderFolder(m) : renderFolders(m));
  else renderMembers(m);
}
function setBadge(k, n) {
  const b = shell?.nav.querySelector(`[data-badge="${k}"]`);
  if (b) { b.textContent = n > 99 ? '99+' : n || ''; b.classList.toggle('show', n > 0); }
}
function updateBadges() {
  if (!shell || !me) return;
  let seen = +localStorage.getItem('sd_seen') || 0;
  const last = state.messages[state.messages.length - 1];
  if (state.view === 'chat' && document.visibilityState === 'visible' && last && (last.createdAt || 0) > seen) {
    seen = last.createdAt; localStorage.setItem('sd_seen', String(seen));
  }
  setBadge('chat', state.view === 'chat' ? 0 : state.messages.filter((m) => authorOf(m) !== me.id && (m.createdAt || 0) > seen).length);
}

/* ───────── 채팅 ───────── */
function renderChat(m) {
  const list = h('div', { class: 'msgs', id: 'msgs' });
  const ta = h('textarea', { rows: 1, placeholder: '메시지 입력', enterkeyhint: 'send', maxlength: 2000, id: 'chatInput' });
  const pick = (accept, multiple, cb) => pickFile(accept, cb, multiple);
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 120) + 'px'; };
  const replyBar = h('div', { class: 'reply-bar', id: 'replyBar' });
  const mentionBox = h('div', { class: 'mention-box' });
  const send = async () => {
    const t = ta.value.trim(); if (!t) return;
    const extra = { ...replyExtra(), mentions: findMentions(t) };
    ta.value = ''; grow(); ta.focus(); setReply(null); mentionBox.innerHTML = '';
    try { await api.sendText(me, t, extra); } catch (e) { toast(errMsg(e)); ta.value = t; grow(); }
  };
  // @멘션: @를 치면 멤버 목록이 뜨고 누르면 이름이 들어감
  const updateMention = () => {
    const before = ta.value.slice(0, ta.selectionStart);
    const mm = before.match(/@([^\s@]*)$/);
    mentionBox.innerHTML = '';
    if (!mm) return;
    const q = mm[1];
    const cand = state.members.filter((u) => u.status === 'approved' && u.id !== me.id && u.name.includes(q));
    for (const u of cand.slice(0, 6)) {
      mentionBox.append(h('button', { type: 'button', class: 'mention-item', onmousedown: (e) => e.preventDefault(), onclick: () => {
        const pos = ta.selectionStart;
        const head = ta.value.slice(0, pos).replace(/@([^\s@]*)$/, '@' + u.name + ' ');
        ta.value = head + ta.value.slice(pos); ta.setSelectionRange(head.length, head.length);
        mentionBox.innerHTML = ''; ta.focus(); grow();
      } }, avatar(u, 'sm'), u.name));
    }
  };
  ta.addEventListener('input', () => { grow(); updateMention(); });
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229 && !isTouch()) { e.preventDefault(); send(); } });
  // 말로 입력: 폰 브라우저의 음성 인식으로 말한 내용을 입력칸에 글자로 채움 (보내기는 직접 누름)
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;
  const mic = SR ? h('button', { type: 'button', class: 'attach mic', 'aria-label': '말로 입력', onmousedown: (e) => e.preventDefault(), onclick: () => {
    if (rec) { rec.stop(); return; }
    rec = new SR();
    rec.lang = 'ko-KR'; rec.interimResults = true; rec.continuous = !isIOS();
    const base = ta.value ? ta.value.replace(/\s*$/, ' ') : '';
    rec.onresult = (e) => {
      let t = '';
      for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript;
      ta.value = base + t; grow();
    };
    rec.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast('마이크 사용을 허용해 주세요'); else if (e.error !== 'no-speech' && e.error !== 'aborted') toast('음성 인식 오류: ' + e.error); };
    rec.onend = () => { rec = null; mic.classList.remove('on'); };
    try { rec.start(); mic.classList.add('on'); toast('말씀하세요… 다시 누르면 멈춥니다'); } catch (e) { rec = null; toast('음성 인식을 시작할 수 없습니다'); }
  } }, ic('micIc')) : null;
  const sendPhotos = async (picked) => {
    const files = limitFiles(picked);
    if (!files.length) return;
    const extra = replyExtra(); setReply(null);
    const t = h('div', { class: 'toast' }, files.length > 1 ? `사진 ${files.length}장을 묶어서 보내는 중…` : '사진을 보내는 중…');
    document.querySelector('.toast')?.remove(); document.body.append(t);
    try {
      await whileUploading(() => api.sendImages(me, files, extra, (d, n) => { t.textContent = `사진 올리는 중… ${d} / ${n}`; }));
      t.remove();
    } catch (e) { t.remove(); console.error(e); toast(errMsg(e)); }
  };
  const sendAny = (kind) => async (f) => {
    if (f.size > 100 * 1024 * 1024) { ask('100MB보다 큰 파일은 보낼 수 없습니다.'); return; }
    const extra = replyExtra(); setReply(null);
    await uploadWithProgress(kind === 'video' ? '동영상' : '파일', (onP) => api.sendFile(me, f, kind, extra, {}, onP));
  };
  const plus = () => sheet(null, [
    { label: '사진', run: () => pick('image/*', true, sendPhotos) },
    { label: '동영상', run: () => pick('video/*', false, sendAny('video')) },
    { label: '파일', run: () => pick('', false, sendAny('file')) },
    { label: '음성 메시지', run: () => voiceRecorder() },
    { label: '투표 만들기', run: () => pollDialog() },
  ]);
  const form = h('form', { class: 'composer', onsubmit: (e) => { e.preventDefault(); if (rec) rec.stop(); send(); } },
    h('button', { type: 'button', class: 'attach', 'aria-label': '더 보내기', onclick: plus }, ic('plus')),
    ta,
    h('button', { type: 'button', class: 'attach', 'aria-label': '이모티콘', onmousedown: (e) => e.preventDefault(), onclick: stickerPicker }, ic('smile')),
    mic,
    h('button', { type: 'submit', class: 'send', 'aria-label': '보내기', onmousedown: (e) => e.preventDefault() }, ic('send')));
  const noticeBar = h('div', { class: 'notice-bar', id: 'noticeBar' });
  const memoBar = h('div', { class: 'memo-bar', id: 'memoBar' });
  m.append(h('div', { class: 'chat' }, noticeBar, memoBar, list, h('div', { class: 'composer-wrap' }, mentionBox, replyBar, form)));
  renderNotice();
  renderMemoBar();
  setReply(chat.replyTo);
  renderMessages(true);
}
async function uploadWithProgress(what, run) {
  const t = h('div', { class: 'toast' }, `${what} 올리는 중… 0%`);
  document.querySelector('.toast')?.remove(); document.body.append(t);
  try {
    await whileUploading(() => run((done, total) => { t.textContent = `${what} 올리는 중… ${total ? Math.round(done / total * 100) : 0}%`; }));
    t.remove(); toast(`${what}을(를) 보냈습니다`);
  } catch (e) { t.remove(); console.error(e); toast(errMsg(e)); }
}

/* ───────── 이모티콘 (희모티콘) ───────── */
const STICKER_PACKS = ['heehoon'];
let stickerData = null;
async function loadStickers() {
  if (stickerData) return stickerData;
  stickerData = await Promise.all(STICKER_PACKS.map(async (p) => ({ pack: p, ...(await (await fetch(`stickers/${p}/index.json`)).json()) })));
  return stickerData;
}
async function stickerPicker() {
  let packs;
  try { packs = await loadStickers(); } catch (e) { toast('이모티콘을 불러오지 못했습니다'); return; }
  const close = () => ov.remove();
  const ov = h('div', { class: 'overlay bottom', onclick: (e) => { if (e.target === ov) close(); } },
    h('div', { class: 'sticker-sheet' },
      ...packs.map((p) => [h('div', { class: 'st-title' }, p.name),
        h('div', { class: 'st-grid' }, ...p.items.map((it) => h('button', { class: 'st-item', 'aria-label': it.label, onclick: async () => {
          close();
          const extra = replyExtra(); setReply(null);
          try { await api.sendSticker(me, `${p.pack}/${it.id}`, it.label, extra); } catch (e) { toast(errMsg(e)); }
        } }, h('img', { src: `stickers/${p.pack}/${it.id}.png`, alt: it.label, loading: 'lazy' }))))]).flat(),
      h('button', { class: 'sheet-btn cancel', onclick: close }, '닫기')));
  document.body.append(ov);
}

/* ───────── 답장 · 멘션 ───────── */
function msgSummary(m) {
  return ({ sticker: '이모티콘', image: '사진', images: `사진 ${(m.images || []).length}장`, video: '동영상', file: m.fileName || '파일', voice: '음성 메시지', poll: '투표: ' + (m.question || '') })[m.type] || m.text || '';
}
function setReply(m) {
  chat.replyTo = m;
  const bar = document.getElementById('replyBar');
  if (!bar) return;
  bar.innerHTML = '';
  if (!m) { bar.classList.remove('on'); return; }
  bar.classList.add('on');
  bar.append(h('div', { class: 'rb-text' }, h('b', {}, `${memberById(authorOf(m))?.name || m.name}에게 답장`), h('span', {}, msgSummary(m).slice(0, 80))),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': '답장 취소', onclick: () => setReply(null) }, ic('close')));
  document.getElementById('chatInput')?.focus();
}
function replyExtra() {
  const m = chat.replyTo;
  return m ? { replyTo: { id: m.id, name: memberById(authorOf(m))?.name || m.name, text: msgSummary(m).slice(0, 120) } } : {};
}
function findMentions(t) {
  return state.members.filter((u) => u.status === 'approved' && t.includes('@' + u.name)).map((u) => u.id);
}
// 글자 속 링크와 @멘션을 눌러지게/굵게 표시
const URL_RE = /https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g;
function richText(text) {
  const frag = document.createDocumentFragment();
  const names = state.members.filter((u) => u.status === 'approved').map((u) => '@' + u.name).sort((a, b) => b.length - a.length);
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp([URL_RE.source, ...names.map(esc)].join('|'), 'g');
  let last = 0, mm;
  while ((mm = re.exec(text))) {
    if (mm.index > last) frag.append(text.slice(last, mm.index));
    const tok = mm[0];
    if (tok.startsWith('@')) frag.append(h('b', { class: 'mention' + (tok === '@' + me.name ? ' me' : '') }, tok));
    else frag.append(h('a', { href: tok, target: '_blank', rel: 'noopener', class: 'link', onclick: (e) => e.stopPropagation() }, tok));
    last = mm.index + tok.length;
  }
  if (last < text.length) frag.append(text.slice(last));
  return frag;
}
function linkCard(url) {
  const box = h('a', { class: 'link-card', href: url, target: '_blank', rel: 'noopener' });
  const fill = (p) => {
    box.innerHTML = '';
    if (!p || !(p.title || p.image)) { box.remove(); return; }
    if (p.image) box.append(h('img', { src: p.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => e.target.remove() }));
    box.append(h('div', { class: 'lc-body' }, h('div', { class: 'lc-title' }, p.title || url), p.description ? h('div', { class: 'lc-desc' }, p.description) : null, h('div', { class: 'lc-site' }, p.siteName || new URL(url).hostname)));
  };
  const c = chat.previews.get(url);
  if (c && c.then) c.then(fill); else if (c !== undefined) fill(c);
  else { const pr = api.linkPreview(url); chat.previews.set(url, pr); pr.then((p) => { chat.previews.set(url, p); fill(p); }); }
  return box;
}

/* ───────── 공지 ───────── */
function renderNotice() {
  const bar = document.getElementById('noticeBar');
  if (!bar) return;
  const n = chat.notice;
  bar.innerHTML = '';
  bar.classList.toggle('on', !!n);
  if (!n) return;
  bar.append(h('button', { class: 'nb-main', onclick: () => jumpTo(n.msgId) }, h('span', { class: 'nb-tag' }, '공지'), h('span', { class: 'nb-text' }, n.text)),
    h('button', { class: 'icon-btn', 'aria-label': '공지 내리기', onclick: async () => { if (await ask('공지를 내릴까요?', '내리기')) api.setNotice(me, null).catch((e) => toast(errMsg(e))); } }, ic('close')));
}

/* ───────── 투표 ───────── */
function pollDialog() {
  const q = h('input', { class: 'field light', placeholder: '예: 12월 모임 날짜', maxlength: 80 });
  const opts = h('div', { class: 'poll-opts' });
  const addOpt = (v = '') => { if (opts.children.length >= 8) return; opts.append(h('input', { class: 'field light', placeholder: `항목 ${opts.children.length + 1}`, maxlength: 40, value: v })); };
  addOpt(); addOpt();
  const multi = h('input', { type: 'checkbox' });
  const err = h('div', { class: 'err dark' });
  const close = () => ov.remove();
  const ov = h('div', { class: 'overlay' }, h('form', { class: 'dialog', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const question = q.value.trim();
    const options = [...opts.children].map((i) => i.value.trim()).filter(Boolean);
    if (!question) { err.textContent = '질문을 입력해 주세요'; return; }
    if (options.length < 2) { err.textContent = '항목을 2개 이상 넣어 주세요'; return; }
    close();
    try { await api.sendPoll(me, { question, options, multi: multi.checked }); } catch (ex) { toast(errMsg(ex)); }
  } },
  h('h3', {}, '투표 만들기'),
  h('label', { class: 'dl' }, '질문'), q,
  h('label', { class: 'dl' }, '항목'), opts,
  h('button', { type: 'button', class: 'btn-ghost add-opt', onclick: () => addOpt() }, '+ 항목 추가'),
  h('label', { class: 'chk' }, multi, ' 여러 개 고를 수 있게'),
  err,
  h('div', { class: 'dlg-act' }, h('button', { type: 'button', class: 'btn-ghost', onclick: close }, '취소'), h('button', { type: 'submit', class: 'btn-sm' }, '올리기'))));
  document.body.append(ov);
  setTimeout(() => q.focus(), 60);
}
function pollBubble(msg) {
  const votes = msg.votes || {};
  const mine = votes[me.id] || [];
  const counts = msg.options.map((_, i) => Object.values(votes).filter((v) => v.includes(i)).length);
  const voters = Object.keys(votes).length;
  const max = Math.max(1, ...counts);
  const vote = (i) => {
    if (msg.closed) return;
    let next = msg.multi ? (mine.includes(i) ? mine.filter((x) => x !== i) : [...mine, i]) : (mine.includes(i) ? [] : [i]);
    api.vote(msg.id, me.id, next).catch((e) => toast(errMsg(e)));
  };
  return h('div', { class: 'bubble poll' },
    h('div', { class: 'poll-q' }, h('span', { class: 'poll-tag' }, msg.closed ? '투표 마감' : '투표'), msg.question),
    h('div', { class: 'poll-sub' }, `${msg.multi ? '복수 선택 · ' : ''}${voters}명 참여`),
    ...msg.options.map((o, i) => h('button', { class: 'poll-opt' + (mine.includes(i) ? ' on' : ''), disabled: !!msg.closed, onclick: (e) => { e.stopPropagation(); vote(i); } },
      h('span', { class: 'po-bar', style: `width:${counts[i] / max * 100}%` }), h('span', { class: 'po-label' }, (mine.includes(i) ? '✓ ' : '') + o), h('span', { class: 'po-n' }, counts[i]))),
    h('button', { class: 'poll-who', onclick: (e) => { e.stopPropagation(); pollVoters(msg); } }, '누가 골랐는지 보기'));
}
function pollVoters(msg) {
  const votes = msg.votes || {};
  sheet(msg.question, msg.options.map((o, i) => ({ label: `${o} — ${Object.entries(votes).filter(([, v]) => v.includes(i)).map(([u]) => memberById(u)?.name || '?').join(', ') || '없음'}`, run: () => {} })));
}

/* ───────── 음성 메시지 ───────── */
function voiceRecorder() {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') { ask('이 브라우저에서는 녹음을 할 수 없습니다.'); return; }
  let mr = null, chunks = [], stream = null, t0 = 0, timer = null, blob = null;
  const time = h('div', { class: 'vr-time' }, '0:00');
  const btn = h('button', { type: 'button', class: 'vr-btn' }, ic('micIc'));
  const sendBtn = h('button', { type: 'button', class: 'btn-sm', disabled: true }, '보내기');
  const hint = h('div', { class: 'sub' }, '버튼을 누르면 녹음이 시작됩니다');
  const stopAll = () => { clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); };
  const close = () => { try { mr?.state === 'recording' && mr.stop(); } catch (e) { /* 무시 */ } stopAll(); ov.remove(); };
  btn.onclick = async () => {
    if (mr && mr.state === 'recording') { mr.stop(); return; }
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { toast('마이크 사용을 허용해 주세요'); return; }
    const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
    mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    chunks = []; blob = null; sendBtn.disabled = true;
    mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    mr.onstop = () => { stopAll(); btn.classList.remove('on'); blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' }); sendBtn.disabled = false; hint.textContent = '다시 누르면 새로 녹음합니다'; };
    mr.start(); t0 = Date.now(); btn.classList.add('on'); hint.textContent = '다시 누르면 멈춥니다';
    timer = setInterval(() => { const s = Math.floor((Date.now() - t0) / 1000); time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; if (s >= 300) mr.stop(); }, 250);
  };
  sendBtn.onclick = async () => {
    if (!blob) return;
    const ext = /mp4/.test(blob.type) ? 'm4a' : 'webm';
    const dur = Math.round((Date.now() - t0) / 1000);
    const file = new File([blob], `voice.${ext}`, { type: blob.type });
    const extra = replyExtra(); setReply(null);
    close();
    await uploadWithProgress('음성 메시지', (onP) => api.sendFile(me, file, 'voice', extra, { duration: dur }, onP));
  };
  const ov = h('div', { class: 'overlay' }, h('div', { class: 'dialog vr' }, h('h3', {}, '음성 메시지'), time, btn, hint,
    h('div', { class: 'dlg-act' }, h('button', { type: 'button', class: 'btn-ghost', onclick: close }, '취소'), sendBtn)));
  document.body.append(ov);
}

/* ───────── 대화 검색 ───────── */
async function openSearch() {
  const input = h('input', { class: 'field light', type: 'search', placeholder: '대화 검색', enterkeyhint: 'search' });
  const out = h('div', { class: 'search-out' }, h('div', { class: 'sub' }, '두 글자 이상 입력하세요'));
  const close = () => ov.remove();
  const ov = h('div', { class: 'search-ov' }, h('div', { class: 'search-top' }, h('button', { class: 'icon-btn', 'aria-label': '닫기', onclick: close }, ic('back')), input), out);
  document.body.append(ov);
  setTimeout(() => input.focus(), 60);
  if (!chat.searchCache) {
    out.innerHTML = ''; out.append(h('div', { class: 'sub' }, '대화를 불러오는 중…'));
    try { chat.searchCache = await api.allMessages(); } catch (e) { out.innerHTML = ''; out.append(h('div', { class: 'sub' }, errMsg(e))); return; }
    out.innerHTML = ''; out.append(h('div', { class: 'sub' }, `대화 ${chat.searchCache.length.toLocaleString()}개에서 찾습니다`));
  }
  let tm = null;
  input.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(run, 200); });
  function run() {
    const q = input.value.trim();
    out.innerHTML = '';
    if (q.length < 2) { out.append(h('div', { class: 'sub' }, '두 글자 이상 입력하세요')); return; }
    const all = chat.searchCache;
    const hits = all.filter((m) => (m.text || m.question || m.fileName || '').includes(q)).reverse();
    out.append(h('div', { class: 'sub' }, `${hits.length.toLocaleString()}개 찾음`));
    for (const m of hits.slice(0, 200)) {
      const text = m.text || m.question || m.fileName || '';
      const i = text.indexOf(q);
      const snip = (i > 30 ? '…' : '') + text.slice(Math.max(0, i - 30), i + q.length + 60);
      const p = snip.split(q);
      out.append(h('button', { class: 'search-hit', onclick: () => { close(); jumpTo(m.id, all.length - all.indexOf(m) + 30); } },
        h('div', { class: 'sh-top' }, h('b', {}, memberById(authorOf(m))?.name || m.name), h('span', { class: 'sub' }, fmtDate(m.createdAt) + ' ' + fmtTime(new Date(m.createdAt)))),
        h('div', { class: 'sh-text' }, ...p.flatMap((x, k) => (k ? [h('mark', {}, q), x] : [x])))));
    }
  }
}
// 특정 메시지로 이동 (필요하면 이전 대화를 더 불러옴)
function jumpTo(id, need) {
  if (state.view !== 'chat') setView('chat');
  const go = () => {
    const el = document.querySelector(`[data-mid="${CSS.escape(id)}"]`);
    if (!el) return false;
    el.scrollIntoView({ block: 'center' });
    el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600);
    return true;
  };
  if (go()) return;
  if (need && need > state.msgLimit) { state.msgLimit = Math.ceil(need / 300) * 300; subscribeMessages(); }
  let tries = 0;
  const iv = setInterval(() => { if (go() || ++tries > 20) clearInterval(iv); }, 300);
}

/* ───────── 프로필 ───────── */
function openProfile(u) {
  if (!u) return;
  const close = () => ov.remove();
  const big = u.photo ? h('img', { class: 'pf-big', src: u.photo, alt: '', onclick: () => openViewer([{ url: u.photo, name: u.name }], 0) }) : avatar(u, 'xl');
  const ov = h('div', { class: 'overlay', onclick: (e) => { if (e.target === ov) close(); } }, h('div', { class: 'dialog profile' },
    h('button', { class: 'icon-btn pf-close', 'aria-label': '닫기', onclick: close }, ic('close')),
    big, h('div', { class: 'pf-name' }, u.name),
    h('div', { class: 'pf-bio' }, u.bio || (u.id === me.id ? '상태메시지를 적어 보세요' : '')),
    h('div', { class: 'sub' }, [fmtPhone(u.phone), fmtBirth(u.birth)].filter(Boolean).join(' · ')),
    h('div', { class: 'dlg-act center' },
      u.id === me.id ? h('button', { class: 'btn-sm', onclick: () => { close(); editBio(); } }, '상태메시지 바꾸기')
        : h('a', { class: 'btn-sm', href: 'tel:' + u.phone }, ic('phone'), '전화'))));
  document.body.append(ov);
}
async function editBio() {
  const v = await dialog('상태메시지', [{ value: me.bio || '', placeholder: '예: 이번 주는 학회 중', max: 60 }], '저장');
  if (v) api.updateMember(me.id, { bio: v[0] }).catch((e) => toast(errMsg(e)));
}

/* ───────── 알림 ───────── */
async function togglePush() {
  const on = (me.fcmTokens || []).length && !me.muted;
  if (on) { await api.setMuted(me, true).catch((e) => toast(errMsg(e))); toast('알림을 껐습니다'); return; }
  if (me.fcmTokens?.length && me.muted) { await api.setMuted(me, false).catch((e) => toast(errMsg(e))); toast('알림을 켰습니다'); return; }
  if (!VAPID_KEY) { ask('알림 기능은 관리자가 서버 설정을 마친 뒤에 켤 수 있습니다.'); return; }
  if (isIOS() && !isStandalone()) { ask('아이폰은 먼저 Safari 공유 버튼 → "홈 화면에 추가"로 앱을 설치하고, 홈 화면의 SD 아이콘으로 열어서 알림을 켜 주세요.'); return; }
  try { await api.enablePush(me, VAPID_KEY); toast('이 기기에서 새 메시지 알림을 받습니다'); }
  catch (e) {
    console.error(e);
    const c = e.code || '';
    ask(c === 'push/denied' ? '알림이 차단되어 있습니다. 브라우저 설정에서 이 사이트의 알림을 허용해 주세요.' : c === 'push/unsupported' ? '이 브라우저는 알림을 지원하지 않습니다.' : '알림을 켜지 못했습니다: ' + (c || e.message));
  }
}

// 읽음 표시: 각 멤버의 lastRead(마지막으로 본 메시지 시각)보다 늦은 메시지는 '안 읽음'
let readTimer = null, readPending = 0;
function markRead() {
  if (state.view !== 'chat' || document.visibilityState !== 'visible') return;
  const last = state.messages.reduce((m, x) => Math.max(m, x.createdAt || 0), 0);
  if (!last || last <= (me.lastRead || 0) || last <= readPending) return;
  readPending = last;
  clearTimeout(readTimer);
  readTimer = setTimeout(() => { api.updateMember(me.id, { lastRead: readPending }).catch((e) => console.warn(e)); }, 1200);
}
function unreadCount(msg, author) {
  if (msg.imported || msg.type === 'system') return 0;
  return state.members.filter((u) => u.status === 'approved' && u.id !== author && u.id !== me.id && !((u.lastRead || 0) >= (msg.createdAt || 0))).length;
}
function renderMessages(forceBottom) {
  const list = document.getElementById('msgs');
  if (!list) return;
  const near = list.scrollHeight - list.scrollTop - list.clientHeight < 150;
  const prevLast = list.dataset.last || '';
  const lastMsg = state.messages[state.messages.length - 1];
  const anchor = list.dataset.anchor ? +list.dataset.anchor : null;
  delete list.dataset.anchor;
  const stick = anchor == null && (forceBottom || near || (lastMsg && authorOf(lastMsg) === me.id && lastMsg.id !== prevLast));
  list.dataset.last = lastMsg?.id || '';
  const keep = list.scrollTop;
  list.innerHTML = '';
  if (!state.messages.length) {
    list.append(h('div', { class: 'empty' }, h('div', { class: 'empty-ic' }, ic('chat')), h('p', {}, '아직 대화가 없습니다'), h('p', { class: 'sub' }, '첫 인사를 남겨 보세요')));
  }
  if (state.messages.length >= state.msgLimit) {
    list.append(h('div', { class: 'older' }, h('button', { class: 'btn-ghost', onclick: loadOlder }, '이전 대화 더 보기')));
  }
  let lastDay = '', lastUid = '', lastTs = 0;
  const msgs = state.messages;
  msgs.forEach((msg, idx) => {
    const ts = msg.createdAt || Date.now();
    const d = new Date(ts);
    const k = dayKey(d);
    if (k !== lastDay) { list.append(h('div', { class: 'day' }, h('span', {}, fmtDay(d)))); lastDay = k; lastUid = ''; }
    if (msg.type === 'system') {
      list.append(systemCard(msg)); lastUid = ''; return;
    }
    const author = authorOf(msg);
    const mine = author === me.id;
    const cont = author === lastUid && ts - lastTs < 5 * 60e3;
    const nx = msgs[idx + 1];
    const showTime = !nx || authorOf(nx) !== author || fmtTime(new Date(nx.createdAt || Date.now())) !== fmtTime(d) || dayKey(new Date(nx.createdAt || Date.now())) !== k;
    lastUid = author; lastTs = ts;
    let bubble;
    if (msg.type === 'image') {
      const ratio = msg.w && msg.h ? `aspect-ratio:${msg.w}/${msg.h}` : '';
      bubble = h('button', { class: 'bubble img' },
        h('img', { src: msg.thumb || msg.url, alt: '사진', style: ratio, onload: () => { if (stick) list.scrollTop = list.scrollHeight; } }));
    } else if (msg.type === 'images') {
      const imgs = msg.images || [];
      const n = imgs.length;
      bubble = h('div', { class: 'bubble imgs n' + Math.min(n, 4) },
        ...imgs.map((g, i) => h('div', { class: 'gcell', 'data-i': i },
          h('img', { src: g.thumb || g.url, alt: '사진', loading: 'lazy', onload: () => { if (stick) list.scrollTop = list.scrollHeight; } }))));
    } else if (msg.type === 'video') {
      bubble = h('div', { class: 'bubble video' }, h('video', { src: msg.url, controls: true, preload: 'metadata', playsinline: true }));
    } else if (msg.type === 'voice') {
      bubble = h('div', { class: 'bubble voice' }, h('audio', { src: msg.url, controls: true, preload: 'metadata' }));
    } else if (msg.type === 'file') {
      bubble = h('a', { class: 'bubble file', href: msg.url, target: '_blank', rel: 'noopener', onclick: (e) => e.stopPropagation() },
        h('span', { class: 'f-ic' }, ic('folder')), h('span', { class: 'f-txt' }, h('b', {}, msg.fileName || '파일'), h('span', { class: 'sub' }, fmtSize(msg.size))));
    } else if (msg.type === 'poll') {
      bubble = pollBubble(msg);
    } else if (msg.type === 'sticker') {
      bubble = h('div', { class: 'bubble sticker' }, h('img', { src: `stickers/${msg.sticker}.png`, alt: msg.text || '이모티콘', onload: () => { if (stick) list.scrollTop = list.scrollHeight; } }));
    } else if (msg.media) bubble = h('div', { class: 'bubble media' }, `[${msg.text}]`);
    else bubble = h('div', { class: 'bubble' + ((msg.mentions || []).includes(me.id) ? ' at-me' : '') }, richText(msg.text || ''));
    if (msg.replyTo) {
      const q = h('div', { class: 'quote', onclick: (e) => { e.stopPropagation(); jumpTo(msg.replyTo.id); } }, h('b', {}, msg.replyTo.name + '에게 답장'), h('span', {}, msg.replyTo.text));
      if (bubble.classList.contains('bubble') && !/img|imgs|video|poll|sticker/.test(bubble.className)) bubble.prepend(q);
      else bubble = h('div', { class: 'stack' }, q, bubble);
    }
    const firstUrl = !msg.media && msg.type === 'text' && !msg.imported ? (msg.text || '').match(URL_RE)?.[0] : null;
    onLongPress(bubble, () => msgActions(msg, mine));
    onDoubleTap(bubble, () => emojiPicker(msg),
      msg.type === 'image' ? () => openViewer([{ url: msg.url, name: msg.name, createdAt: msg.createdAt }], 0)
      : msg.type === 'images' ? (e) => {
        const cell = e.target.closest('.gcell');
        openViewer(msg.images.map((g) => ({ url: g.url, name: msg.name, createdAt: msg.createdAt })), cell ? +cell.dataset.i : 0);
      } : null);
    const avEl = !mine ? (cont ? h('div', { class: 'av sp' }) : avatar(memberById(author) || { name: msg.name })) : null;
    if (avEl && !cont && memberById(author)) avEl.addEventListener('click', () => openProfile(memberById(author)));
    list.append(h('div', { class: 'row' + (mine ? ' mine' : '') + (cont ? ' cont' : ''), 'data-mid': msg.id },
      avEl,
      h('div', { class: 'col' },
        !mine && !cont ? h('div', { class: 'who' }, memberById(author)?.name || msg.name) : null,
        h('div', { class: 'line' }, bubble, (() => {
          const n = unreadCount(msg, author);
          return n || showTime ? h('div', { class: 'meta' }, n ? h('span', { class: 'unread' }, n) : null, showTime ? h('time', {}, fmtTime(d)) : null) : null;
        })()),
        firstUrl ? linkCard(firstUrl) : null,
        reactionChips(msg))));
  });
  list.scrollTop = anchor != null ? list.scrollHeight - anchor : stick ? list.scrollHeight : keep;
  markRead();
}
const EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
function toggleReaction(msg, emoji) {
  const cur = (msg.reactions || {})[me.id];
  api.react(msg.id, me.id, cur === emoji ? null : emoji).catch((e) => toast(errMsg(e)));
}
function reactionChips(msg) {
  const r = msg.reactions || {};
  const counts = new Map();
  for (const [uid, e] of Object.entries(r)) if (e) counts.set(e, [...(counts.get(e) || []), uid]);
  if (!counts.size) return null;
  return h('div', { class: 'reacts' }, ...[...counts].map(([e, uids]) => h('button', {
    class: 'react' + (uids.includes(me.id) ? ' on' : ''),
    title: uids.map((u) => memberById(u)?.name || '').join(', '),
    onclick: () => toggleReaction(msg, e),
  }, e, h('span', {}, uids.length))));
}
function emojiRow(msg) {
  const mineR = (msg.reactions || {})[me.id];
  return (close) => h('div', { class: 'emoji-row' }, ...EMOJIS.map((e) => h('button', { class: 'emoji' + (mineR === e ? ' on' : ''), onclick: () => { close(); toggleReaction(msg, e); } }, e)));
}
function emojiPicker(msg) { navigator.vibrate?.(8); sheet(null, [], emojiRow(msg)); }
function msgActions(msg, mine) {
  sheet(null, [
    { label: '답장', run: () => setReply(msg) },
    msg.type === 'text' && msg.text ? { label: '복사', run: () => navigator.clipboard?.writeText(msg.text).then(() => toast('복사했습니다')).catch(() => toast('복사할 수 없습니다')) } : null,
    (msg.type === 'text' || msg.type === 'poll') ? { label: '공지로 올리기', run: () => api.setNotice(me, msg).then(() => toast('공지로 올렸습니다')).catch((e) => toast(errMsg(e))) } : null,
    msg.type === 'poll' && mine && !msg.closed ? { label: '투표 마감', run: () => api.closePoll(msg.id).catch((e) => toast(errMsg(e))) } : null,
    msg.type === 'image' ? { label: '크게 보기', run: () => openViewer([{ url: msg.url, name: msg.name, createdAt: msg.createdAt }], 0) } : null,
    (mine || me.role === 'admin') ? { label: '삭제', danger: true, run: async () => { if (await ask('메시지를 삭제할까요?', '삭제')) { try { await api.deleteMessage(msg); } catch (e) { toast(errMsg(e)); } } } } : null,
  ], emojiRow(msg));
}

/* ───────── 사진첩 ───────── */
function renderFolders(m) {
  const grid = h('div', { class: 'folders' });
  if (!state.folders.length) {
    grid.append(h('div', { class: 'empty' }, h('div', { class: 'empty-ic' }, ic('folder')), h('p', {}, '아직 폴더가 없습니다'), h('p', { class: 'sub' }, '"새 폴더"로 모임별 사진을 정리해 보세요')));
  }
  for (const f of state.folders) {
    grid.append(h('button', { class: 'folder', onclick: () => openFolder(f) },
      h('div', { class: 'cover' }, f.cover ? h('img', { src: f.cover, alt: '', loading: 'lazy' }) : ic('folder', 'ic cover-ic')),
      h('div', { class: 'f-name' }, f.name),
      h('div', { class: 'f-count' }, `사진 ${f.count || 0}장`)));
  }
  const memo = memoryFolders();
  m.append(h('div', { class: 'pad' },
    h('div', { class: 'sec-head' }, h('h2', {}, '사진첩'), h('button', { class: 'btn-ghost', onclick: newFolder }, '새 폴더')),
    memo.length ? h('button', { class: 'memo-card', onclick: openMemories },
      h('div', { class: 'mc-covers' }, ...memo.slice(0, 3).map((f) => f.cover ? h('img', { src: f.cover, alt: '' }) : null)),
      h('div', { class: 'mc-text' }, h('b', {}, '📅 ○년 전 오늘'.replace('○', memo.map((f) => thisYear() - +f.dateKey.slice(0, 4)).join('·'))), h('span', { class: 'sub' }, '그날의 사진과 대화 보기'))) : null,
    h('button', { class: 'btn-primary', onclick: () => pickFile('image/*', uploadByDate, true) }, ic('plus'), `사진 올리기 · 날짜별 자동 정리`),
    h('div', { id: 'uprog' }),
    grid));
}
// 사진을 찍은 날짜별로 나눠 날짜 폴더(날짜마다 하나, 모두 함께 씀)에 넣음
async function uploadByDate(picked) {
  const files = limitFiles(picked);
  if (!files.length) return;
  const box = document.getElementById('uprog');
  const bar = h('div', { class: 'bar-in' });
  const count = h('span', {}, `0 / ${files.length}`);
  const prog = h('div', { class: 'prog' }, h('div', { class: 'prog-top' }, h('span', {}, '날짜별로 정리해 올리는 중… 화면을 켜 두세요'), count), h('div', { class: 'bar' }, bar));
  box?.append(prog);
  await keepAwake(true);
  const note = h('div', { class: 'awake-note' }, '📤 ' + AWAKE_NOTE);
  document.body.append(note);
  const items = await Promise.all(files.map(async (file) => ({ file, at: await readTakenAt(file) })));
  const groups = new Map();
  for (const it of items) { const k = dayKey(new Date(it.at)); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it); }
  let done = 0, fail = 0;
  for (const list of groups.values()) {
    list.sort((a, b) => a.at - b.at);
    try {
      const fid = await api.ensureDateFolder(me, list[0].at);
      await api.uploadPhotos(me, fid, list.map((x) => x.file), (d, t, err) => {
        if (err) fail++;
        count.textContent = `${done + d} / ${files.length}`;
        bar.style.width = ((done + d) / files.length) * 100 + '%';
      }, list.map((x) => x.at));
    } catch (e) { console.error(e); fail += list.length; }
    done += list.length;
  }
  prog.remove(); note.remove(); keepAwake(false);
  toast(fail ? `${files.length - fail}장 올림 · ${fail}장 실패` : `사진 ${files.length}장을 날짜 폴더 ${groups.size}곳에 정리했습니다`);
}
async function newFolder() {
  const v = await dialog('새 폴더', [{ placeholder: '예: 2026 송년회', max: 30, check: need('폴더 이름을 입력해 주세요') }], '만들기');
  if (!v) return;
  try { await api.createFolder(me, v[0]); } catch (e) { toast(errMsg(e)); }
}
function openFolder(f) {
  state.openFolder = f; state.photos = [];
  renderView();
  unsub('photos');
  subs.photos = api.watchPhotos(f.id, (list) => { state.photos = list; renderPhotoGrid(); });
}
function closeFolder() { unsub('photos'); state.openFolder = null; state.photos = []; if (shell && state.view === 'photos') renderView(); }
const canEditFolder = (f) => f.uid === me.id || me.role === 'admin';
function renderFolder(m) {
  const f = state.openFolder;
  const input = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: () => { const files = limitFiles([...input.files]); input.value = ''; if (files.length) upload(f, files); } });
  m.append(h('div', { class: 'pad' },
    h('div', { class: 'folder-head' },
      h('button', { class: 'icon-btn', 'aria-label': '뒤로', onclick: closeFolder }, ic('back')),
      h('div', { class: 'fh-text' }, h('h2', { id: 'fhName' }, f.name), h('div', { class: 'sub', id: 'fhCount' }, `사진 ${f.count || 0}장 · ${f.owner || ''} 만듦`)),
      h('button', { class: 'icon-btn', 'aria-label': '폴더 메뉴', onclick: () => folderMenu(f) }, ic('more'))),
    h('button', { class: 'btn-primary', onclick: () => input.click() }, ic('plus'), `사진 올리기 (한 번에 ${MAX_PHOTOS}장까지)`),
    input,
    h('div', { id: 'uprog' }),
    h('div', { class: 'grid', id: 'pgrid' })));
  renderPhotoGrid();
}
function updateFolderHeader() {
  const f = state.openFolder, n = document.getElementById('fhName');
  if (!n) return;
  n.textContent = f.name;
  document.getElementById('fhCount').textContent = `사진 ${f.count || 0}장 · ${f.owner || ''} 만듦`;
}
function renderPhotoGrid() {
  const g = document.getElementById('pgrid');
  if (!g) return;
  g.innerHTML = '';
  if (!state.photos.length) { g.append(h('div', { class: 'empty small' }, h('p', { class: 'sub' }, '아직 사진이 없습니다'))); return; }
  const f = state.openFolder;
  const opts = { canDelete: (p) => p.uid === me.id || me.role === 'admin' || f.uid === me.id, onDelete: (p) => api.deletePhoto(f.id, p) };
  let lastDay = '';
  state.photos.forEach((p, i) => {
    const d = new Date(p.createdAt || Date.now());
    const k = dayKey(d);
    if (k !== lastDay) { lastDay = k; g.append(h('div', { class: 'grid-day' }, `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 ${WD[d.getDay()]}요일`)); }
    g.append(h('button', { class: 'cell', onclick: () => openViewer(state.photos, i, opts) }, h('img', { src: p.thumb || p.url, alt: '', loading: 'lazy' })));
  });
}
async function upload(f, files) {
  const box = document.getElementById('uprog');
  const bar = h('div', { class: 'bar-in' });
  const count = h('span', {}, `0 / ${files.length}`);
  const prog = h('div', { class: 'prog' }, h('div', { class: 'prog-top' }, h('span', {}, '사진 올리는 중… 화면을 켜 두세요'), count), h('div', { class: 'bar' }, bar));
  box?.append(prog);
  let fail = 0;
  const times = await Promise.all(files.map(readTakenAt));
  await whileUploading(() => api.uploadPhotos(me, f.id, files, (done, total, err) => {
    if (err) fail++;
    count.textContent = `${done} / ${total}`;
    bar.style.width = (done / total) * 100 + '%';
  }, times));
  prog.remove();
  toast(fail ? `${files.length - fail}장 올림 · ${fail}장 실패` : `사진 ${files.length}장을 올렸습니다`);
}
function folderMenu(f) {
  const edit = canEditFolder(f);
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [new File([new Blob(['x'], { type: 'image/jpeg' })], 'a.jpg', { type: 'image/jpeg' })] }));
  sheet(f.name, [
    canShare ? { label: `사진 ${f.count || 0}장 폰에 저장`, run: () => downloadFolder(f, 'share') } : null,
    { label: `압축파일(zip)로 모두 받기`, run: () => downloadFolder(f, 'zip') },
    edit ? { label: '이름 바꾸기', run: async () => { const v = await dialog('폴더 이름 바꾸기', [{ value: f.name, max: 30, check: need('폴더 이름을 입력해 주세요') }]); if (v) api.renameFolder(f.id, v[0]).catch((e) => toast(errMsg(e))); } } : null,
    !edit ? null : { label: '폴더 삭제', danger: true, run: async () => {
      if (!(await ask(`"${f.name}" 폴더와 안의 사진 ${f.count || 0}장을 모두 삭제할까요?\n되돌릴 수 없습니다.`, '삭제'))) return;
      try { await api.deleteFolder(f); toast('폴더를 삭제했습니다'); closeFolder(); } catch (e) { toast(errMsg(e)); }
    } },
  ]);
}

/* ───────── 폴더 사진 내려받기 ───────── */
async function downloadFolder(f, mode) {
  let list;
  try { list = await api.getPhotos(f.id); } catch (e) { toast(errMsg(e)); return; }
  if (!list.length) { toast('사진이 없습니다'); return; }
  const t = h('div', { class: 'toast' }, `사진 모으는 중… 0 / ${list.length}`);
  document.querySelector('.toast')?.remove(); document.body.append(t);
  const files = []; let fail = 0;
  await keepAwake(true);
  try {
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      try {
        const res = await fetch(p.url);
        if (!res.ok) throw new Error(res.status);
        const blob = await res.blob();
        const d = new Date(p.createdAt || Date.now());
        const nm = `${f.name.replace(/[\\/:*?"<>|]/g, '')}_${String(i + 1).padStart(3, '0')}.jpg`;
        files.push({ name: nm, blob, date: d });
      } catch (e) { console.error(e); fail++; }
      t.textContent = `사진 모으는 중… ${i + 1} / ${list.length}`;
    }
  } finally { keepAwake(false); }
  t.remove();
  if (!files.length) {
    ask('사진을 내려받지 못했습니다.\n관리자가 사진 저장소의 "내려받기 허용(CORS)" 설정을 한 번 해야 합니다.');
    return;
  }
  if (mode === 'share') {
    const fl = files.map((x) => new File([x.blob], x.name, { type: 'image/jpeg' }));
    try { await navigator.share({ files: fl, title: f.name }); return; }
    catch (e) { if (e.name === 'AbortError') return; console.warn(e); }
  }
  const zipped = makeZip(await Promise.all(files.map(async (x) => ({ name: x.name, data: new Uint8Array(await x.blob.arrayBuffer()), date: x.date }))));
  const a = h('a', { href: URL.createObjectURL(zipped), download: `${f.name}.zip` });
  document.body.append(a); a.click(); a.remove();
  toast(fail ? `${files.length}장 받음 · ${fail}장 실패` : `사진 ${files.length}장을 압축파일로 받았습니다`);
}

/* ───────── 생일 자동 축하 ───────── */
let bdayChecked = '';
async function checkBirthdays() {
  const now = new Date();
  const key = ymd(now);
  if (bdayChecked === key || now.getHours() < 7 || !state.members.length) return;
  bdayChecked = key;
  for (const u of birthdaysFor(now.getFullYear(), now.getMonth() + 1, now.getDate())) {
    try {
      await api.postSystemOnce(me, `bday-${key}-${u.id}`, { kind: 'bday', target: u.id, text: `🎂 오늘은 ${u.name} 생일입니다! 다 같이 축하해 주세요` });
    } catch (e) { console.warn(e); }
  }
}
function systemCard(msg) {
  const u = msg.target ? memberById(msg.target) : null;
  if (msg.kind === 'bday') {
    return h('div', { class: 'sys-card bday', 'data-mid': msg.id },
      h('div', { class: 'sc-top' }, u ? avatar(u, 'lg') : null, h('div', { class: 'sc-cake' }, '🎂')),
      h('div', { class: 'sc-text' }, msg.text),
      u && u.id !== me.id ? h('button', { class: 'btn-sm', onclick: () => api.sendSticker(me, 'heehoon/bday', '생일 축하해', { mentions: [u.id] }).catch((e) => toast(errMsg(e))) }, '🎉 희모티콘으로 축하하기')
        : u ? h('div', { class: 'sub' }, '생일 축하해요! 🎉') : null);
  }
  return h('div', { class: 'sys-card', 'data-mid': msg.id }, h('div', { class: 'sc-text' }, msg.text || ''));
}

/* ───────── ○년 전 오늘 ───────── */
const thisYear = () => new Date().getFullYear();
function memoryFolders() {
  const mmdd = ymd(new Date()).slice(5);
  return state.folders.filter((f) => f.dateKey && f.dateKey.slice(5) === mmdd && +f.dateKey.slice(0, 4) < thisYear() && (f.count || 0) > 0)
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey));
}
let memoMsgs = null, memoKey = '';
async function loadMemoryMessages() {
  const key = ymd(new Date());
  if (memoKey === key && memoMsgs) return memoMsgs;
  memoKey = key;
  const now = new Date(), out = [];
  for (let y = thisYear() - 1; y >= 2015; y--) {
    const a = new Date(y, now.getMonth(), now.getDate()).getTime();
    try {
      const list = (await api.messagesBetween(a, a + 864e5, 20)).filter((m) => m.type === 'text' && !m.media && m.text);
      if (list.length) out.push({ y, list });
    } catch (e) { console.warn(e); break; }
  }
  memoMsgs = out;
  return out;
}
async function renderMemoBar() {
  const bar = document.getElementById('memoBar');
  if (!bar) return;
  let seen = ''; try { seen = localStorage.getItem('sd_memo_seen') || ''; } catch (e) { /* 저장 불가 */ }
  const key = ymd(new Date());
  if (seen === key) return;
  const msgs = await loadMemoryMessages();
  const years = [...new Set([...memoryFolders().map((f) => +f.dateKey.slice(0, 4)), ...msgs.map((x) => x.y)])].sort((a, b) => b - a);
  if (!years.length || !document.getElementById('memoBar')) return;
  bar.innerHTML = '';
  bar.classList.add('on');
  bar.append(h('button', { class: 'mb-main', onclick: openMemories }, h('span', { class: 'mb-tag' }, '📅 추억'), h('span', {}, `${years.map((y) => thisYear() - y).join('·')}년 전 오늘, 우리는…`)),
    h('button', { class: 'icon-btn', 'aria-label': '오늘은 그만 보기', onclick: () => { try { localStorage.setItem('sd_memo_seen', key); } catch (e) { /* 저장 불가 */ } bar.classList.remove('on'); } }, ic('close')));
}
async function openMemories() {
  const body = h('div', { class: 'memo-body' }, h('div', { class: 'sub' }, '불러오는 중…'));
  const close = () => ov.remove();
  const now = new Date();
  const ov = h('div', { class: 'search-ov' }, h('div', { class: 'search-top' }, h('button', { class: 'icon-btn', 'aria-label': '닫기', onclick: close }, ic('back')),
    h('h2', { class: 'memo-title' }, `${now.getMonth() + 1}월 ${now.getDate()}일의 추억`)), body);
  document.body.append(ov);
  const msgs = await loadMemoryMessages();
  const folders = memoryFolders();
  const years = [...new Set([...folders.map((f) => +f.dateKey.slice(0, 4)), ...msgs.map((x) => x.y)])].sort((a, b) => b - a);
  body.innerHTML = '';
  if (!years.length) { body.append(h('div', { class: 'empty' }, h('p', {}, '이 날의 추억이 아직 없습니다'))); return; }
  for (const y of years) {
    const sec = h('div', { class: 'memo-year' }, h('h3', {}, `${thisYear() - y}년 전 · ${y}년`));
    const f = folders.find((x) => +x.dateKey.slice(0, 4) === y);
    if (f) {
      const grid = h('div', { class: 'memo-photos' });
      sec.append(grid);
      api.getPhotos(f.id).then((ps) => {
        ps.forEach((p, i) => grid.append(h('button', { class: 'cell', onclick: () => openViewer(ps, i) }, h('img', { src: p.thumb || p.url, alt: '', loading: 'lazy' }))));
      }).catch(() => {});
      sec.append(h('button', { class: 'btn-ghost', onclick: () => { close(); setView('photos'); openFolder(f); } }, `폴더 열기 · 사진 ${f.count}장`));
    }
    const m = msgs.find((x) => x.y === y);
    if (m) {
      sec.append(h('div', { class: 'memo-msgs' }, ...m.list.slice(0, 12).map((x) => h('div', { class: 'memo-msg' },
        h('b', {}, memberById(authorOf(x))?.name || x.name), h('span', {}, x.text), h('time', {}, fmtTime(new Date(x.createdAt)))))));
    }
    body.append(sec);
  }
}

/* ───────── 일정 (달력) ───────── */
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
function birthdaysFor(y, m, d) {
  return state.members.filter((u) => u.status === 'approved' && u.birth).filter((u) => {
    let [, bm, bd] = u.birth.split('-').map(Number);
    if (bm === 2 && bd === 29 && !isLeap(y)) bd = 28;
    return bm === m && bd === d;
  });
}
const eventsOn = (key) => state.events.filter((e) => e.date === key).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
function renderCalendar(m) {
  const c = state.cal;
  if (!c.sel) c.sel = ymd(new Date());
  const startW = new Date(c.y, c.m, 1).getDay();
  const days = new Date(c.y, c.m + 1, 0).getDate();
  const todayK = ymd(new Date());
  const move = (n) => { const d = new Date(c.y, c.m + n, 1); c.y = d.getFullYear(); c.m = d.getMonth(); c.sel = ymd(d); renderView(); };
  const head = h('div', { class: 'cal-head' },
    h('button', { class: 'icon-btn', 'aria-label': '이전 달', onclick: () => move(-1) }, ic('left')),
    h('div', { class: 'cal-title' }, `${c.y}년 ${c.m + 1}월`),
    h('button', { class: 'icon-btn', 'aria-label': '다음 달', onclick: () => move(1) }, ic('right')),
    h('button', { class: 'btn-ghost today-btn', onclick: () => { const t = new Date(); c.y = t.getFullYear(); c.m = t.getMonth(); c.sel = ymd(t); renderView(); } }, '오늘'));
  const grid = h('div', { class: 'cal-grid' }, ...WD.map((w, i) => h('div', { class: 'cal-wd' + (i === 0 ? ' sun' : i === 6 ? ' sat' : '') }, w)));
  for (let i = 0; i < startW; i++) grid.append(h('div', { class: 'cal-cell blank' }));
  for (let d = 1; d <= days; d++) {
    const key = ymd(new Date(c.y, c.m, d));
    const wd = (startW + d - 1) % 7;
    const items = [
      ...birthdaysFor(c.y, c.m + 1, d).map((u) => h('div', { class: 'chip bd' }, u.name)),
      ...eventsOn(key).map((e) => h('div', { class: 'chip ev' }, e.title)),
    ];
    grid.append(h('button', {
      class: 'cal-cell' + (key === todayK ? ' today' : '') + (key === c.sel ? ' sel' : '') + (wd === 0 ? ' sun' : wd === 6 ? ' sat' : ''),
      onclick: () => { c.sel = key; renderView(); },
    }, h('span', { class: 'cal-num' }, d), ...items.slice(0, 3), items.length > 3 ? h('div', { class: 'chip more' }, `+${items.length - 3}`) : null));
  }
  for (let i = startW + days; i % 7; i++) grid.append(h('div', { class: 'cal-cell blank' }));

  const sd = parseYmd(c.sel);
  const bds = birthdaysFor(sd.getFullYear(), sd.getMonth() + 1, sd.getDate());
  const evs = eventsOn(c.sel);
  const detail = h('div', { class: 'day-detail' },
    h('div', { class: 'dd-head' }, h('h3', {}, `${sd.getMonth() + 1}월 ${sd.getDate()}일 ${WD[sd.getDay()]}요일`),
      h('button', { class: 'btn-sm', onclick: () => editEvent(null, c.sel) }, ic('plus'), '일정 추가')),
    !bds.length && !evs.length ? h('div', { class: 'sub dd-empty' }, '이 날은 일정이 없습니다') : null,
    ...bds.map((u) => h('div', { class: 'dd-item bd' }, avatar(u, 'sm'),
      h('div', { class: 'dd-main' }, h('div', { class: 'dd-title' }, `${u.name} 생일`), h('div', { class: 'sub' }, `${u.birth.slice(0, 4)}년생`)))),
    ...evs.map((e) => h('button', { class: 'dd-item ev', onclick: () => eventActions(e) },
      h('div', { class: 'dd-time' }, e.time ? fmtHM(e.time) : '하루 종일'),
      h('div', { class: 'dd-main' }, h('div', { class: 'dd-title' }, e.title),
        e.place ? h('div', { class: 'sub' }, e.place) : null,
        e.memo ? h('div', { class: 'sub memo' }, e.memo) : null,
        h('div', { class: 'sub tiny' }, `${memberById(e.uid)?.name || e.owner || ''} 등록`)))));
  m.append(h('div', { class: 'pad cal' }, head, grid, detail));
}
async function editEvent(ev, dateKey) {
  const v = await dialog(ev ? '일정 수정' : '일정 추가', [
    { label: '제목', placeholder: '예: 12월 정기 모임', value: ev?.title, max: 40, check: need('제목을 입력해 주세요') },
    { label: '날짜', type: 'date', value: ev?.date || dateKey, check: need('날짜를 골라 주세요'), noFocus: true },
    { label: '시간 (비워 두면 하루 종일)', type: 'time', value: ev?.time || '' },
    { label: '장소', placeholder: '예: 강남역 ○○식당', value: ev?.place, max: 60 },
    { label: '메모', placeholder: '회비, 준비물 등', value: ev?.memo, max: 200 },
  ], ev ? '저장' : '추가');
  if (!v) return;
  const data = { title: v[0], date: v[1], time: v[2], place: v[3], memo: v[4] };
  try {
    if (ev) await api.updateEvent(ev.id, data); else await api.addEvent(me, data);
    const d = parseYmd(data.date); state.cal.y = d.getFullYear(); state.cal.m = d.getMonth(); state.cal.sel = data.date;
    if (state.view === 'calendar') renderView();
    toast(ev ? '일정을 고쳤습니다' : '일정을 추가했습니다');
  } catch (e) { toast(errMsg(e)); }
}
function eventActions(e) {
  if (!(e.uid === me.id || me.role === 'admin')) return;
  sheet(e.title, [
    { label: '수정', run: () => editEvent(e) },
    { label: '삭제', danger: true, run: async () => { if (await ask(`"${e.title}" 일정을 삭제할까요?`, '삭제')) api.deleteEvent(e.id).catch((x) => toast(errMsg(x))); } },
  ]);
}

/* ───────── 회비 장부 ───────── */
const won = (n) => (n < 0 ? '-' : '') + Math.abs(Math.round(n)).toLocaleString('ko-KR') + '원';
const parseWon = (v) => +String(v || '').replace(/[^\d]/g, '') || 0;
function moneyInput(value) {
  const i = h('input', { class: 'field light money', inputmode: 'numeric', placeholder: '0', value: value ? value.toLocaleString('ko-KR') : '' });
  i.addEventListener('input', () => { const n = parseWon(i.value); i.value = n ? n.toLocaleString('ko-KR') : ''; });
  return i;
}
function ledgerRows() {
  const start = state.ledgerStart;
  let bal = start ? start.amount : 0;
  return (state.ledger || []).filter((e) => !start || e.date >= start.date).map((e) => { bal += e.kind === 'in' ? e.amount : -e.amount; return { ...e, balance: bal }; });
}
function renderLedger(m) {
  const admin = me.role === 'admin';
  const start = state.ledgerStart;
  const rows = ledgerRows();
  const balance = rows.length ? rows[rows.length - 1].balance : (start ? start.amount : 0);
  const wrap = h('div', { class: 'pad' });
  const ym = ymd(new Date()).slice(0, 7);
  const thisMonth = rows.filter((r) => r.date.startsWith(ym));
  const inM = thisMonth.filter((r) => r.kind === 'in').reduce((a, r) => a + r.amount, 0);
  const outM = thisMonth.filter((r) => r.kind === 'out').reduce((a, r) => a + r.amount, 0);
  wrap.append(h('div', { class: 'bal-card' },
    h('div', { class: 'bal-label' }, 'SD 통장 잔액'),
    h('div', { class: 'bal-amt' }, start ? won(balance) : '—'),
    start ? h('div', { class: 'bal-sub' }, `${start.date.replace(/-/g, '.')} 시작 잔액 ${won(start.amount)}`) : h('div', { class: 'bal-sub' }, admin ? '먼저 지금 통장 잔액을 넣어 주세요' : '아직 장부가 시작되지 않았습니다'),
    start ? h('div', { class: 'bal-month' }, h('span', {}, `이번 달 입금 ${won(inM)}`), h('span', {}, `출금 ${won(outM)}`)) : null,
    admin ? h('button', { class: 'bal-edit', onclick: editStart }, start ? '시작 잔액 수정' : '시작 잔액 입력') : null));
  if (start) {
    wrap.append(h('div', { class: 'led-act' },
      h('button', { class: 'btn-primary in', onclick: () => ledgerForm(null, 'in') }, ic('plus'), '입금'),
      h('button', { class: 'btn-primary out', onclick: () => ledgerForm(null, 'out') }, ic('plus'), '출금')));
  }
  if (start && !rows.length) wrap.append(h('div', { class: 'empty small' }, h('p', { class: 'sub' }, '아직 기록이 없습니다. 입금·출금을 눌러 기록하세요.')));
  let lastMonth = '', cur = null;
  [...rows].reverse().forEach((r) => {
    const mo = r.date.slice(0, 7);
    if (mo !== lastMonth) {
      lastMonth = mo;
      const [y, mm] = mo.split('-');
      wrap.append(h('h3', { class: 'sec' }, `${y}년 ${+mm}월`));
      cur = h('div', { class: 'list' }); wrap.append(cur);
    }
    const who = r.member ? memberById(r.member)?.name : '';
    cur.append(h('button', { class: 'led-row', onclick: () => ledgerDetail(r) },
      h('div', { class: 'led-day' }, String(+r.date.slice(8))),
      h('div', { class: 'led-main' }, h('div', { class: 'led-memo' }, r.memo || (r.kind === 'in' ? '입금' : '출금')), h('div', { class: 'sub' }, [who, r.receipt ? '영수증 있음' : ''].filter(Boolean).join(' · '))),
      r.receipt ? h('img', { class: 'led-rc', src: r.receipt.thumb || r.receipt.url, alt: '영수증' }) : null,
      h('div', { class: 'led-amt' }, h('div', { class: r.kind === 'in' ? 'plus' : 'minus' }, (r.kind === 'in' ? '+' : '-') + won(r.amount)), h('div', { class: 'sub' }, won(r.balance)))));
  });
  m.append(wrap);
}
async function editStart() {
  const s = state.ledgerStart;
  const amt = moneyInput(s?.amount);
  const date = h('input', { class: 'field light', type: 'date', value: s?.date || ymd(new Date()) });
  const err = h('div', { class: 'err dark' });
  const close = () => ov.remove();
  const ov = h('div', { class: 'overlay' }, h('form', { class: 'dialog', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const n = parseWon(amt.value);
    if (!date.value) { err.textContent = '날짜를 골라 주세요'; return; }
    close();
    try { await api.setLedgerStart(me, n, date.value); toast('시작 잔액을 저장했습니다'); } catch (ex) { toast(errMsg(ex)); }
  } }, h('h3', {}, '시작 잔액'),
  h('p', { class: 'sub dl-note' }, '통장 앱에 보이는 지금 잔액과 그 날짜를 넣으세요. 이 날 이후의 입출금만 장부에 기록합니다.'),
  h('label', { class: 'dl' }, '잔액 (원)'), amt, h('label', { class: 'dl' }, '기준 날짜'), date, err,
  h('div', { class: 'dlg-act' }, h('button', { type: 'button', class: 'btn-ghost', onclick: close }, '취소'), h('button', { type: 'submit', class: 'btn-sm' }, '저장'))));
  document.body.append(ov);
  setTimeout(() => amt.focus(), 60);
}
function ledgerForm(e, kind0) {
  let kind = e ? e.kind : kind0;
  let file = null;
  const seg = h('div', { class: 'seg2' });
  const drawSeg = () => { seg.innerHTML = ''; for (const [k, l] of [['in', '입금'], ['out', '출금']]) seg.append(h('button', { type: 'button', class: (kind === k ? 'on ' : '') + k, onclick: () => { kind = k; drawSeg(); } }, l)); };
  drawSeg();
  const date = h('input', { class: 'field light', type: 'date', value: e?.date || ymd(new Date()) });
  const amt = moneyInput(e?.amount);
  const memo = h('input', { class: 'field light', placeholder: '예: 12월 회비 / 송년회 식대', maxlength: 60, value: e?.memo || '' });
  const member = h('select', { class: 'field light sel wide' }, h('option', { value: '' }, '선택 안 함'),
    ...state.members.filter((u) => u.status === 'approved').map((u) => h('option', { value: u.id }, u.name)));
  member.value = e?.member || '';
  const pv = h('div', { class: 'rc-pv' }, e?.receipt ? h('img', { src: e.receipt.thumb || e.receipt.url, alt: '' }) : h('span', { class: 'sub' }, '영수증 사진 없음'));
  const pickRc = h('button', { type: 'button', class: 'btn-ghost', onclick: () => pickFile('image/*', (f) => { file = f; pv.innerHTML = ''; pv.append(h('img', { src: URL.createObjectURL(f), alt: '' })); }) }, e?.receipt ? '영수증 바꾸기' : '영수증 사진 넣기');
  const err = h('div', { class: 'err dark' });
  const btn = h('button', { type: 'submit', class: 'btn-sm' }, e ? '저장' : '기록');
  const close = () => ov.remove();
  const ov = h('div', { class: 'overlay' }, h('form', { class: 'dialog', novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    const n = parseWon(amt.value);
    if (!n) { err.textContent = '금액을 넣어 주세요'; return; }
    if (!date.value) { err.textContent = '날짜를 골라 주세요'; return; }
    btn.disabled = true; btn.textContent = '저장하는 중…';
    try {
      await whileUploading(() => api.saveLedger(me, e?.id, { kind, date: date.value, amount: n, memo: memo.value.trim(), member: member.value || null }, file, e?.receipt));
      close(); toast('기록했습니다');
    } catch (ex) { console.error(ex); err.textContent = errMsg(ex); btn.disabled = false; btn.textContent = e ? '저장' : '기록'; }
  } }, h('h3', {}, e ? '기록 수정' : '입출금 기록'), seg,
  h('label', { class: 'dl' }, '날짜'), date, h('label', { class: 'dl' }, '금액 (원)'), amt,
  h('label', { class: 'dl' }, '내용'), memo, h('label', { class: 'dl' }, '누구 (회비 낸 사람 등)'), member,
  h('label', { class: 'dl' }, '영수증'), pv, pickRc, err,
  h('div', { class: 'dlg-act' }, h('button', { type: 'button', class: 'btn-ghost', onclick: close }, '취소'), btn)));
  document.body.append(ov);
  setTimeout(() => amt.focus(), 60);
}
function ledgerDetail(r) {
  const admin = me.role === 'admin';
  sheet(`${r.date.replace(/-/g, '.')} · ${r.memo || (r.kind === 'in' ? '입금' : '출금')} · ${(r.kind === 'in' ? '+' : '-') + won(r.amount)}${r.by ? ' · ' + r.by + ' 기록' : ''}`, [
    r.receipt ? { label: '영수증 보기', run: () => openViewer([{ url: r.receipt.url, name: r.memo || '영수증', createdAt: 0 }], 0) } : null,
    admin ? { label: '수정', run: () => ledgerForm(r) } : null,
    admin ? { label: '삭제', danger: true, run: async () => { if (await ask('이 기록을 삭제할까요?', '삭제')) api.deleteLedger(r).catch((x) => toast(errMsg(x))); } } : null,
  ]);
}

/* ───────── 멤버 ───────── */
function memberRow(u, admin) {
  const bdToday = u.birth && u.birth.slice(5) === ymd(new Date()).slice(5);
  return h('div', { class: 'item' }, h('button', { class: 'av-btn', 'aria-label': `${u.name} 프로필`, onclick: () => openProfile(u) }, avatar(u)),
    h('div', { class: 'it-main', onclick: () => openProfile(u) },
      h('div', { class: 'it-name' }, u.name, u.role === 'admin' ? h('span', { class: 'tag' }, '관리자') : null, u.id === me.id ? h('span', { class: 'tag me' }, '나') : null, bdToday ? h('span', { class: 'tag bd' }, '오늘 생일') : null),
      h('div', { class: 'sub' }, h('span', { class: 'nw' }, fmtPhone(u.phone)), u.birth ? ' · ' : null, u.birth ? h('span', { class: 'nw' }, fmtBirth(u.birth)) : null),
      u.bio ? h('div', { class: 'sub bio' }, u.bio) : null,
      admin && u.mustChangePw && u.status === 'approved' ? h('div', { class: 'sub tiny warn' }, '아직 첫 로그인 전') : null),
    u.id !== me.id && u.status === 'approved' ? h('a', { class: 'icon-btn call', href: 'tel:' + u.phone, 'aria-label': `${u.name}에게 전화` }, ic('phone')) : null,
    admin && u.id !== me.id ? h('button', { class: 'icon-btn', 'aria-label': '회원 메뉴', onclick: () => memberMenu(u) }, ic('more')) : null);
}
function renderMembers(m) {
  const admin = me.role === 'admin';
  const byName = (a, b) => (a.role === 'admin' ? -1 : 0) - (b.role === 'admin' ? -1 : 0) || a.name.localeCompare(b.name, 'ko');
  const active = state.members.filter((u) => u.status === 'approved').sort(byName);
  const removed = state.members.filter((u) => u.status !== 'approved').sort(byName);
  const wrap = h('div', { class: 'pad' });

  wrap.append(h('div', { class: 'me-card' }, avatar(me, 'lg'),
    h('div', { class: 'me-info' }, h('div', { class: 'me-name' }, me.name, admin ? h('span', { class: 'tag' }, '관리자') : null),
      h('div', { class: 'sub light' }, h('span', { class: 'nw' }, fmtPhone(me.phone)), me.birth ? ' · ' : null, me.birth ? h('span', { class: 'nw' }, fmtBirth(me.birth)) : null)),
    h('button', { class: 'icon-btn light', 'aria-label': '내 정보 메뉴', onclick: meMenu }, ic('more'))));

  wrap.append(h('div', { class: 'sec-row' }, h('h3', { class: 'sec' }, '멤버 ', h('b', {}, active.length)),
    admin ? h('button', { class: 'btn-sm', onclick: () => memberForm(null) }, ic('plus'), '회원 등록') : null));
  wrap.append(h('div', { class: 'list' }, ...active.map((u) => memberRow(u, admin))));
  if (admin && removed.length) {
    wrap.append(h('h3', { class: 'sec' }, '내보낸 회원 ', h('b', {}, removed.length)));
    wrap.append(h('div', { class: 'list dim' }, ...removed.map((u) => memberRow(u, admin))));
  }
  const inst = installCard();
  if (inst) wrap.append(inst);
  m.append(wrap);
}
function memberForm(u) {
  const isNew = !u;
  let photoFile = null;
  const pv = h('div', { class: 'pf-photo' }, u?.photo ? h('img', { src: u.photo, alt: '' }) : ic('people', 'ic pf-ic'));
  const file = h('input', {
    type: 'file', accept: 'image/*', hidden: true, onchange: () => {
      const f = file.files[0]; if (!f) return;
      photoFile = f; pv.innerHTML = ''; pv.append(h('img', { src: URL.createObjectURL(f), alt: '' }));
    },
  });
  const name = h('input', { class: 'field light', placeholder: '이름', value: u?.name || '', maxlength: 20, autocomplete: 'off' });
  const phone = h('input', { class: 'field light', placeholder: '010-0000-0000', inputmode: 'numeric', value: u ? fmtPhone(u.phone) : '', maxlength: 13, disabled: !isNew, autocomplete: 'off' });
  phone.addEventListener('input', () => { phone.value = fmtPhone(phone.value); });
  const birth = h('input', { class: 'field light', type: 'date', value: u?.birth || '', max: ymd(new Date()) });
  const err = h('div', { class: 'err dark' });
  const okLabel = isNew ? '등록' : '저장';
  const btn = h('button', { type: 'submit', class: 'btn-sm' }, okLabel);
  const close = () => ov.remove();
  const ov = h('div', { class: 'overlay' }, h('form', {
    class: 'dialog', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      const nm = name.value.trim(), ph = phone.value.replace(/\D/g, ''), bd = birth.value;
      if (!nm) { err.textContent = '이름을 입력해 주세요'; return; }
      if (isNew && !/^01\d{8,9}$/.test(ph)) { err.textContent = '휴대전화 번호를 정확히 입력해 주세요'; return; }
      btn.disabled = true; btn.textContent = isNew ? '등록하는 중…' : '저장하는 중…';
      try {
        if (isNew) { await api.registerMember({ name: nm, phone: ph, birth: bd }, photoFile); toast(`${nm} 님 등록 완료 · 처음 비밀번호 ${DEFAULT_PW}`); }
        else { await api.updateMember(u.id, { name: nm, birth: bd }); if (photoFile) await api.setPhoto(u.id, photoFile, u.photoPath); toast('저장했습니다'); }
        close();
      } catch (ex) { console.error(ex); err.textContent = errMsg(ex); btn.disabled = false; btn.textContent = okLabel; }
    },
  },
  h('h3', {}, isNew ? '회원 등록' : '회원 정보 수정'),
  h('button', { type: 'button', class: 'pf-pick', onclick: () => file.click() }, pv, h('span', { class: 'pf-label' }, u?.photo ? '사진 바꾸기' : '사진 넣기')), file,
  h('label', { class: 'dl' }, '이름'), name,
  h('label', { class: 'dl' }, isNew ? '휴대전화 번호' : '휴대전화 번호 (로그인 아이디라 바꿀 수 없음)'), phone,
  h('label', { class: 'dl' }, '생년월일'), birth,
  isNew ? h('p', { class: 'sub dl-note' }, `처음 비밀번호는 ${DEFAULT_PW}입니다. 처음 로그인할 때 본인이 새 비밀번호로 바꿉니다.`) : null,
  err,
  h('div', { class: 'dlg-act' }, h('button', { type: 'button', class: 'btn-ghost', onclick: close }, '취소'), btn)));
  document.body.append(ov);
}
function pickPhoto(cb) { pickFile('image/*', cb); }
function pickFile(accept, cb, multiple = false) {
  const f = h('input', { type: 'file', accept: accept || null, multiple, hidden: true, onchange: () => { const all = [...f.files]; f.remove(); if (all.length) cb(multiple ? all : all[0]); } });
  document.body.append(f); // 아이폰은 화면에 붙어 있는 입력칸만 열 수 있음
  f.click();
}
function memberMenu(u) {
  sheet(u.name, [
    { label: '정보 수정', run: () => memberForm(u) },
    u.status === 'approved'
      ? { label: '모임에서 내보내기', danger: true, run: () => decide(u, 'removed') }
      : { label: '다시 멤버로 들이기', run: () => decide(u, 'approved') },
  ]);
}
async function decide(u, status) {
  if (status === 'removed' && !(await ask(`${u.name} 님을 모임에서 내보낼까요?\n나중에 다시 들일 수 있습니다.`, '내보내기'))) return;
  try { await api.setStatus(u.id, status); toast('처리했습니다'); } catch (e) { toast(errMsg(e)); }
}
function meMenu() {
  sheet(me.name, [
    { label: (me.fcmTokens || []).length && !me.muted ? '새 메시지 알림 끄기' : '새 메시지 알림 켜기', run: togglePush },
    { label: '상태메시지 바꾸기', run: editBio },
    { label: '프로필 사진 바꾸기', run: () => pickPhoto(async (f) => { toast('사진을 올리는 중…'); try { await api.setPhoto(me.id, f, me.photoPath); toast('사진을 바꿨습니다'); } catch (e) { toast(errMsg(e)); } }) },
    { label: '글씨 크기', run: () => sheet('글씨 크기', ZOOMS.map(([l, z]) => ({ label: (getZoom() === z ? '✓ ' : '') + l, run: () => { applyZoom(z); fitViewport(); renderView(); } }))) },
    { label: '비밀번호 바꾸기', run: async () => {
      const v = await dialog('비밀번호 바꾸기', [
        { type: 'password', placeholder: '지금 비밀번호', autocomplete: 'current-password', check: need('지금 비밀번호를 입력해 주세요') },
        { type: 'password', placeholder: '새 비밀번호 (6자 이상)', autocomplete: 'new-password', check: (x) => (x.length >= 6 ? '' : '새 비밀번호는 6자 이상이어야 합니다') },
        { type: 'password', placeholder: '새 비밀번호 확인', autocomplete: 'new-password', check: (x, all) => (x === all[1] ? '' : '새 비밀번호가 서로 다릅니다') },
      ], '바꾸기');
      if (!v) return;
      try { await api.changePassword(v[0], v[1]); toast('비밀번호를 바꿨습니다'); } catch (e) { toast(errMsg(e)); }
    } },
    me.role === 'admin' ? { label: '카카오톡 대화 가져오기', run: importKakao } : null,
    { label: '로그아웃', danger: true, run: async () => { if (await ask('로그아웃할까요?', '로그아웃')) api.signOut(); } },
  ]);
}
/* ───────── 카카오톡 대화 가져오기 (관리자) ───────── */
const fmtYmd = (t) => { const d = new Date(t); return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`; };
const IMG_RE = /\.(jpe?g|png|gif|webp|heic)$/i;
function importKakao() {
  // 카톡 파일은 확장자가 없을 때가 있어 모든 파일 허용. 대화 파일과 사진을 함께 고를 수 있음
  pickFile('', async (picked) => {
    // 압축파일(zip)을 고르면 안의 대화 파일과 사진을 꺼냄
    let files = [];
    for (const f of picked) {
      if (!isZip(f)) { files.push(f); continue; }
      toast('압축파일을 푸는 중…');
      try { files = files.concat(await readZip(f)); } catch (e) { console.error(e); ask(e.message || '압축파일을 풀 수 없습니다'); return; }
    }
    const photosPicked = files.filter((f) => IMG_RE.test(f.name) || /^image\//.test(f.type));
    const txt = files.find((f) => /\.txt$/i.test(f.name)) || files.find((f) => !photosPicked.includes(f) && !/\.(mp4|mov|m4a|pdf)$/i.test(f.name));
    if (!txt) { ask('대화 파일(KakaoTalkChats.txt)도 함께 골라 주세요.\n사진은 대화 파일에 적힌 이름으로 원래 자리를 찾아 들어갑니다.'); return; }
    let parsed;
    try { parsed = parseKakao(await txt.text()); } catch (e) { console.error(e); toast('파일을 읽을 수 없습니다'); return; }
    parsed.photoFiles = photosPicked;
    if (!parsed.messages.length) {
      ask('카카오톡 대화 파일이 아닌 것 같습니다.\n카톡 채팅방 설정 → 대화 내용 내보내기 → "텍스트 메시지만 저장"으로 받은 파일을 골라 주세요.');
      return;
    }
    kakaoDialog(parsed);
  }, true);
}
function guessMember(kname) {
  const members = state.members.filter((u) => u.status === 'approved');
  const base = kname.replace(/[\s\d]+$/, '').trim();
  return members.find((u) => u.name === kname) || members.find((u) => u.name === base)
    || members.find((u) => base && (base.startsWith(u.name) || u.name.startsWith(base))) || null;
}
function kakaoDialog({ messages, names, photoFiles = [] }) {
  const since = me.kakaoUntil || 0;
  const byName = new Map(photoFiles.map((f) => [f.name, f]));
  const photoMsgs = messages.filter((x) => x.files && x.files.some((n) => byName.has(n)));
  const photoCount = photoMsgs.reduce((n, x) => n + x.files.filter((f) => byName.has(f)).length, 0);
  const todo = messages.filter((x) => x.ts > since);
  const members = state.members.filter((u) => u.status === 'approved');
  const selects = names.map(({ name, count }) => {
    const g = guessMember(name);
    const sel = h('select', { class: 'field light sel' },
      h('option', { value: '' }, '멤버 아님'),
      ...members.map((u) => h('option', { value: u.id }, u.name)));
    sel.value = g ? g.id : '';
    return { name, count, sel };
  });
  const bar = h('div', { class: 'bar-in' });
  const progText = h('span', {}, '');
  const prog = h('div', { class: 'prog', style: 'display:none' }, h('div', { class: 'prog-top' }, h('span', {}, '가져오는 중… 화면을 닫지 마세요'), progText), h('div', { class: 'bar' }, bar));
  const err = h('div', { class: 'err dark' });
  const label = [todo.length ? `대화 ${todo.length.toLocaleString()}개` : '', photoCount ? `사진 ${photoCount}장` : ''].filter(Boolean).join(' · ');
  const btn = h('button', { type: 'submit', class: 'btn-sm' }, label ? `${label} 가져오기` : '새로 가져올 것 없음');
  if (!label) btn.disabled = true;
  const close = () => ov.remove();
  const ov = h('div', { class: 'overlay' }, h('form', {
    class: 'dialog wide', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      const map = Object.fromEntries(selects.map((s) => [s.name, s.sel.value]));
      const who = (n) => { const u = map[n] ? memberById(map[n]) : null; return { fromUid: u ? u.id : null, displayName: u ? u.name : n }; };
      const photoSet = new Set(photoMsgs);
      // 사진을 함께 넣는 새 메시지는 [사진] 글자 대신 사진으로 들어감
      const items = todo.filter((x) => !photoSet.has(x)).map((x) => ({ ...x, ...who(x.name) }));
      const jobs = photoMsgs.map((x) => ({ ts: x.ts, kakaoName: x.name, ...who(x.name), files: x.files.map((n) => byName.get(n)).filter(Boolean), deletePlaceholder: x.ts <= since }));
      btn.disabled = true; cancel.disabled = true; err.textContent = '';
      prog.style.display = '';
      try {
        const prog1 = (what) => (d, t) => { progText.textContent = `${what} ${d.toLocaleString()} / ${t.toLocaleString()}`; bar.style.width = (d / t) * 100 + '%'; };
        await whileUploading(async () => {
          if (items.length) await api.importMessages(me, items, prog1('대화'));
          if (jobs.length) await api.importKakaoPhotos(me, jobs, prog1('사진'));
        });
        if (todo.length) await api.updateMember(me.id, { kakaoUntil: todo[todo.length - 1].ts });
        close();
        toast(`카톡에서 ${label}을 가져왔습니다`);
        state.msgLimit = 300; subscribeMessages();
        setView('chat');
      } catch (ex) {
        console.error(ex);
        err.textContent = ex.code === 'already' ? '이 대화는 이미 가져왔습니다.' : errMsg(ex);
        btn.disabled = false; cancel.disabled = false; prog.style.display = 'none';
      }
    },
  },
  h('h3', {}, '카카오톡 대화 가져오기'),
  h('p', { class: 'sub dl-note' }, `${fmtYmd(messages[0].ts)} ~ ${fmtYmd(messages[messages.length - 1].ts)} · 메시지 ${messages.length.toLocaleString()}개`),
  since ? h('p', { class: 'sub dl-note' }, `지난번에 가져온 ${fmtYmd(since)} 이후의 새 메시지 ${todo.length.toLocaleString()}개만 가져옵니다.`) : null,
  photoFiles.length ? h('p', { class: 'sub dl-note' }, `고른 사진 ${photoFiles.length}장 중 ${photoCount}장을 대화의 원래 자리와 사진첩 "채팅방 사진" 폴더에 넣습니다.`) : null,
  h('p', { class: 'sub dl-note' }, photoFiles.length ? '카톡 이름을 앱 멤버와 짝지어 주세요.' : '카톡 이름을 앱 멤버와 짝지어 주세요. 사진·이모티콘은 [사진]처럼 글자로 표시됩니다. 사진도 넣으려면 "모든 메시지 저장" 폴더의 대화 파일과 사진을 함께 고르세요.'),
  h('div', { class: 'map-list' }, ...selects.map((s) => h('div', { class: 'map-row' },
    h('div', { class: 'map-name' }, h('b', {}, s.name), h('span', { class: 'sub' }, ` ${s.count.toLocaleString()}개`)), s.sel))),
  prog, err,
  h('div', { class: 'dlg-act' }, h('button', { type: 'button', class: 'btn-ghost', onclick: close }, '취소'), btn)));
  const cancel = ov.querySelector('.btn-ghost');
  document.body.append(ov);
}

function installCard() {
  if (isStandalone()) return null;
  const ios = isIOS();
  return h('div', { class: 'install' },
    h('img', { class: 'in-logo', src: 'icons/logo-256.png', alt: '' }),
    h('div', { class: 'in-text' },
      h('div', { class: 'in-title' }, '홈 화면에 추가하기'),
      h('div', { class: 'sub' }, ios ? 'Safari 아래쪽 공유 버튼을 누르고 "홈 화면에 추가"를 고르세요.' : deferredPrompt ? '앱처럼 바로 열 수 있습니다.' : '브라우저 메뉴(⋮)에서 "홈 화면에 추가"를 고르세요.')),
    !ios && deferredPrompt ? h('button', { class: 'btn-sm', onclick: async () => { const p = deferredPrompt; deferredPrompt = null; p.prompt(); await p.userChoice.catch(() => {}); renderView(); } }, '설치') : null);
}

boot();
