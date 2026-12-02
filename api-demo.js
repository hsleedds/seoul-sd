// 미리보기(데모) 모드: Firebase 없이 화면을 확인하기 위한 가짜 데이터. 새로고침하면 처음으로 돌아갑니다.
import { prepareImage, newId } from './util.js';
import { isMediaText } from './kakao.js';

const art = (c1, c2, label) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' width='900' height='675'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='${c1}'/><stop offset='1' stop-color='${c2}'/></linearGradient></defs><rect width='900' height='675' fill='url(#g)'/><circle cx='700' cy='170' r='90' fill='rgba(255,255,255,.18)'/><path d='M0 520 L260 330 L450 470 L620 360 L900 560 L900 675 L0 675Z' fill='rgba(0,0,0,.18)'/><text x='44' y='620' font-family='sans-serif' font-size='38' fill='rgba(255,255,255,.9)'>${label}</text></svg>`);

export async function createApi() {
  const now = Date.now(), M = 60e3, H = 60 * M, D = 24 * H;
  const users = [
    { id: 'me', name: '이혁상', phone: '01020392875', birth: '1975-03-14', status: 'approved', role: 'admin', createdAt: now - 40 * D },
    { id: 'u2', name: '김도윤', phone: '01011112222', birth: '1975-07-02', status: 'approved', role: 'member', createdAt: now - 39 * D },
    { id: 'u3', name: '박준서', phone: '01033334444', birth: '1975-12-02', status: 'approved', role: 'member', createdAt: now - 39 * D },
    { id: 'u4', name: '최현우', phone: '01055556666', birth: '1974-10-21', status: 'approved', role: 'member', createdAt: now - 38 * D },
    { id: 'u5', name: '정민재', phone: '01077778888', birth: '1975-05-30', status: 'approved', role: 'member', createdAt: now - 37 * D },
  ];
  const msg = (uid, text, ago) => ({ id: newId(), uid, name: users.find(u => u.id === uid).name, type: 'text', text, createdAt: now - ago });
  const messages = [
    msg('u2', '이번 달 모임 날짜 정해야지', 26 * H),
    msg('u3', '난 셋째 주 토요일 좋아', 26 * H - 4 * M),
    msg('u4', '나도 토요일 괜찮음', 26 * H - 3 * M),
    msg('me', '좋아. 20일 토요일 저녁 7시로 하자. 장소는 강남역 근처로 알아볼게', 25 * H),
    msg('u5', '👍', 25 * H - 2 * M),
    msg('u2', '송년회 사진 사진첩에 올려놨어', 50 * M),
    msg('u3', '오 잘 나왔네 ㅋㅋ', 40 * M),
  ];
  messages.push({ id: newId(), uid: 'u4', name: '최현우', type: 'image', url: art('#3d6b8f', '#c9a46b', '제주'), thumb: art('#3d6b8f', '#c9a46b', '제주'), createdAt: now - 12 * M });
  messages.push(msg('u4', '지난번 제주 사진도 한 장', 11 * M));

  const ph = (uid, c1, c2, label, ago) => { const u = art(c1, c2, label); return { id: newId(), uid, name: users.find(x => x.id === uid).name, url: u, thumb: u, createdAt: now - ago }; };
  const photos = {
    f1: [ph('u2', '#1f3a5f', '#b48a4c', '건배', 3 * H), ph('u2', '#4b2e2e', '#d9a066', '단체사진', 3 * H), ph('me', '#22313f', '#7aa6c2', '2차', 2 * H), ph('u3', '#3c2f4f', '#e0b48a', '야경', 2 * H)],
    f2: [ph('u4', '#2e5e4e', '#a8d0b9', '1번 홀', 9 * D), ph('u4', '#3d6b8f', '#c9a46b', '바다', 9 * D), ph('u5', '#5b7f4a', '#e3d59a', '라운드', 8 * D)],
    f3: [ph('me', '#6b5b4b', '#d8c3a5', '1994', 20 * D), ph('u3', '#585858', '#bdbdbd', '연건캠퍼스', 20 * D)],
  };
  const folders = [
    { id: 'f1', name: '2026 송년회', uid: 'u2', owner: '김도윤', createdAt: now - 3 * H },
    { id: 'f2', name: '제주 골프 여행', uid: 'u4', owner: '최현우', createdAt: now - 9 * D },
    { id: 'f3', name: '학창 시절', uid: 'me', owner: '이혁상', createdAt: now - 20 * D },
  ];
  const syncFolder = (f) => { const list = photos[f.id] || []; f.count = list.length; f.cover = list.length ? [...list].sort((a, b) => b.createdAt - a.createdAt)[0].thumb : null; };
  folders.forEach(syncFolder);

  const dk = (off) => { const t = new Date(now + off * D); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
  const events = [
    { id: 'e1', title: '12월 정기 모임', date: dk(18), time: '19:00', place: '강남역 근처', memo: '회비 5만 원', uid: 'me', owner: '이혁상' },
    { id: 'e2', title: '송년 골프', date: dk(9), time: '07:30', place: '용평', memo: '', uid: 'u4', owner: '최현우' },
    { id: 'e3', title: '김도윤 딸 결혼식', date: dk(31), time: '12:00', place: '신라호텔', memo: '', uid: 'u2', owner: '김도윤' },
  ];
  const dateFolder = (me, ms) => {
    const t = new Date(ms), p2 = (n) => String(n).padStart(2, '0');
    const key = `${t.getFullYear()}-${p2(t.getMonth() + 1)}-${p2(t.getDate())}`, id = 'd-' + key;
    let f = folders.find(x => x.id === id);
    if (!f) { f = { id, dateKey: key, name: `${t.getFullYear()}년 ${t.getMonth() + 1}월 ${t.getDate()}일`, uid: me.id, owner: me.name, count: 0, cover: null, createdAt: new Date(t.getFullYear(), t.getMonth(), t.getDate(), 12).getTime() }; folders.push(f); photos[id] = []; }
    return f;
  };
  const chatFolder = (me) => {
    let f = folders.find(x => x.id === 'chat-photos');
    if (!f) { f = { id: 'chat-photos', name: '채팅방 사진', uid: me.id, owner: me.name, count: 0, cover: null, createdAt: Date.now() }; folders.push(f); photos[f.id] = []; }
    return f;
  };
  let notice = null;
  let ledgerStart = null; const ledger = [];
  { const t = new Date(now); const p2 = (n) => String(n).padStart(2, '0');
    const y2 = t.getFullYear() - 2, key = `${y2}-${p2(t.getMonth() + 1)}-${p2(t.getDate())}`, at = new Date(y2, t.getMonth(), t.getDate(), 20).getTime();
    folders.push({ id: 'd-' + key, dateKey: key, name: `${y2}년 ${t.getMonth() + 1}월 ${t.getDate()}일`, uid: 'u2', owner: '김도윤', createdAt: at });
    photos['d-' + key] = [ph('u2', '#6b3f3f', '#e0a96d', '그날의 회식', 0), ph('u3', '#2f4f6b', '#9cc3e0', '2차', 0)].map((p) => ({ ...p, createdAt: at }));
    syncFolder(folders[folders.length - 1]);
    messages.push({ id: 'old1', uid: 'u4', name: '최현우', type: 'text', text: '오늘 진짜 재밌었다 ㅋㅋ 다음엔 제주 가자', imported: true, createdAt: at + 3600e3 });
    messages.push({ id: 'old2', uid: 'u2', name: '김도윤', type: 'text', text: '사진 내가 정리해서 올릴게', imported: true, createdAt: at + 3700e3 });
    users.find(u => u.id === 'u3').birth = `1975-${p2(t.getMonth() + 1)}-${p2(t.getDate())}`; }
  const listeners = new Set();
  const emit = () => [...listeners].forEach(fn => fn());
  const watch = (fn) => { listeners.add(fn); setTimeout(fn, 0); return () => listeners.delete(fn); };
  const wait = (t = 250) => new Promise(r => setTimeout(r, t));

  let authed = null;
  const authCbs = new Set();
  const setAuth = (v) => { authed = v; authCbs.forEach(f => f(authed)); };

  return {
    demo: true,
    onAuth(cb) { authCbs.add(cb); setTimeout(() => cb(authed), 0); return () => authCbs.delete(cb); },
    async signIn(phone, pw) {
      await wait();
      const u = users.find(x => x.phone === phone);
      if (u && u.id !== 'me') {
        if (pw !== (u.pw || '000000')) { const e = new Error(); e.code = 'auth/invalid-credential'; throw e; }
        setAuth({ uid: u.id, phone });
      } else setAuth({ uid: 'me', phone: '01020392875' });
    },
    async signOut() { setAuth(null); },
    async changePassword(oldPw, newPw) { await wait(); const u = users.find(x => x.id === authed.uid); u.pw = newPw; u.mustChangePw = false; emit(); },

    watchMe(uid, cb) { return watch(() => { const u = users.find(x => x.id === uid); cb(u ? { ...u } : null); }); },
    watchMembers(cb) { return watch(() => cb(users.map(u => ({ ...u })))); },
    async setupAdmin() {},
    async registerMember({ name, phone, birth }, photoFile) {
      await wait(400);
      if (users.some(u => u.phone === phone)) { const e = new Error(); e.code = 'auth/email-already-in-use'; throw e; }
      const id = newId();
      users.push({ id, name, phone, birth, photo: null, status: 'approved', role: 'member', mustChangePw: true, createdAt: Date.now() });
      if (photoFile) await this.setPhoto(id, photoFile);
      emit();
      return id;
    },
    async updateMember(uid, fields) { Object.assign(users.find(u => u.id === uid), fields); emit(); },
    async setStatus(uid, status) { users.find(u => u.id === uid).status = status; emit(); },
    async setPhoto(uid, file) { const { thumb } = await prepareImage(file, 640); users.find(u => u.id === uid).photo = URL.createObjectURL(thumb.blob); emit(); },

    watchLedger(cb) { return watch(() => cb(ledgerStart ? { ...ledgerStart } : null, [...ledger].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt))); },
    async setLedgerStart(me, amount, date) { ledgerStart = { amount, date, by: me.name }; emit(); },
    async saveLedger(me, id, entry, file) {
      const data = { ...entry };
      if (file) { const { full, thumb } = await prepareImage(file); data.receipt = { url: URL.createObjectURL(full.blob), thumb: URL.createObjectURL(thumb.blob) }; }
      if (id) Object.assign(ledger.find(x => x.id === id), data); else ledger.push({ id: newId(), ...data, uid: me.id, by: me.name, createdAt: Date.now() });
      emit();
    },
    async deleteLedger(e) { const i = ledger.findIndex(x => x.id === e.id); if (i >= 0) ledger.splice(i, 1); emit(); },
    async postSystemOnce(me, id, data) { if (messages.some(m => m.id === id)) return false; messages.push({ id, uid: me.id, name: 'SD', type: 'system', ...data, createdAt: Date.now() }); emit(); return true; },
    async messagesBetween(a, b, max = 30) { return [...messages].filter(m => m.createdAt >= a && m.createdAt < b).sort((x, y) => x.createdAt - y.createdAt).slice(0, max); },
    async getPhotos(fid) { return [...(photos[fid] || [])].sort((a, b) => a.createdAt - b.createdAt); },
    watchEvents(cb) { return watch(() => cb(events.map(e => ({ ...e })))); },
    async addEvent(me, data) { events.push({ id: newId(), ...data, uid: me.id, owner: me.name }); emit(); },
    async updateEvent(id, data) { Object.assign(events.find(e => e.id === id), data); emit(); },
    async deleteEvent(id) { const i = events.findIndex(e => e.id === id); if (i >= 0) events.splice(i, 1); emit(); },
    watchMessages(cb, max = 300) { return watch(() => cb([...messages].sort((a, b) => a.createdAt - b.createdAt).slice(-max))); },
    async importMessages(me, items, onProgress) {
      for (let i = 0; i < items.length; i += 400) {
        for (const x of items.slice(i, i + 400)) messages.push({ id: newId(), uid: me.id, fromUid: x.fromUid || null, name: x.displayName || x.name, kakaoName: x.name, type: 'text', text: x.text, media: isMediaText(x.text), imported: true, createdAt: x.ts });
        await wait(120); onProgress(Math.min(items.length, i + 400), items.length);
      }
      emit();
      return items.length;
    },
    async sendText(me, text, extra = {}) { messages.push({ id: newId(), uid: me.id, name: me.name, type: 'text', text, ...extra, createdAt: Date.now() }); emit(); },
    sendImage(me, file, extra) { return this.sendImages(me, [file], extra); },
    async sendImages(me, files, extra = {}, onProgress) {
      const imgs = [];
      for (const file of files) { const { full, thumb } = await prepareImage(file); imgs.push({ url: URL.createObjectURL(full.blob), thumb: URL.createObjectURL(thumb.blob), w: full.w, h: full.h }); onProgress?.(imgs.length, files.length); }
      const id = newId(), f = dateFolder(me, Date.now());
      const body = imgs.length === 1 ? { type: 'image', ...imgs[0] } : { type: 'images', images: imgs };
      messages.push({ id, uid: me.id, name: me.name, albumFid: f.id, ...body, ...extra, createdAt: Date.now() });
      imgs.forEach((g, i) => photos[f.id].push({ id: imgs.length === 1 ? id : `${id}_${i}`, uid: me.id, name: me.name, url: g.url, thumb: g.thumb, createdAt: Date.now() }));
      syncFolder(f); emit();
    },
    async sendFile(me, file, kind, extra = {}, meta = {}, onProgress) {
      onProgress?.(file.size, file.size);
      messages.push({ id: newId(), uid: me.id, name: me.name, type: kind, url: URL.createObjectURL(file), fileName: file.name, size: file.size, mime: file.type, ...meta, ...extra, createdAt: Date.now() }); emit();
    },
    async sendSticker(me, sticker, label, extra = {}) { messages.push({ id: newId(), uid: me.id, name: me.name, type: 'sticker', sticker, text: `(이모티콘) ${label}`, ...extra, createdAt: Date.now() }); emit(); },
    async sendPoll(me, poll) { messages.push({ id: newId(), uid: me.id, name: me.name, type: 'poll', ...poll, votes: {}, createdAt: Date.now() }); emit(); },
    async vote(id, uid, picks) { const m = messages.find(x => x.id === id); m.votes = { ...(m.votes || {}) }; if (picks && picks.length) m.votes[uid] = picks; else delete m.votes[uid]; emit(); },
    async closePoll(id) { messages.find(x => x.id === id).closed = true; emit(); },
    watchNotice(cb) { return watch(() => cb(notice ? { ...notice } : null)); },
    async setNotice(me, msg) { notice = msg ? { msgId: msg.id, text: msg.text || msg.question || '', author: msg.name, by: me.name, createdAt: Date.now() } : null; emit(); },
    async allMessages() { return [...messages].sort((a, b) => a.createdAt - b.createdAt); },
    async linkPreview(url) {
      const yt = url.match(/(?:youtu\.be\/|v=|shorts\/)([\w-]{11})/);
      return yt ? { url, title: '유튜브 영상 (미리보기 예시)', description: '', image: `https://i.ytimg.com/vi/${yt[1]}/hqdefault.jpg`, siteName: 'YouTube' } : { url, title: '링크 미리보기 예시', description: url, image: '', siteName: new URL(url).hostname };
    },
    async enablePush() { const e = new Error('demo'); e.code = 'push/demo'; throw e; },
    async setMuted(me, muted) { users.find(u => u.id === me.id).muted = muted; emit(); },
    async importKakaoPhotos(me, jobs, onProgress) {
      const total = jobs.reduce((n, j) => n + j.files.length, 0); let done = 0;
      for (const j of jobs) {
        if (j.deletePlaceholder) { const i = messages.findIndex(m => m.imported && m.media && m.createdAt === j.ts && m.kakaoName === j.kakaoName); if (i >= 0) messages.splice(i, 1); }
        const f = dateFolder(me, j.ts);
        for (let k = 0; k < j.files.length; k++) {
          const { full, thumb } = await prepareImage(j.files[k]);
          const url = URL.createObjectURL(full.blob), t = URL.createObjectURL(thumb.blob);
          messages.push({ id: newId(), uid: me.id, fromUid: j.fromUid, name: j.displayName, kakaoName: j.kakaoName, type: 'image', url, thumb: t, w: full.w, h: full.h, imported: true, createdAt: j.ts + k });
          photos[f.id].push({ id: newId(), uid: me.id, name: j.displayName, url, thumb: t, createdAt: j.ts + k });
          syncFolder(f); onProgress(++done, total);
        }
      }
      emit(); return done;
    },
    async react(id, uid, emoji) { const m = messages.find(x => x.id === id); m.reactions = { ...(m.reactions || {}) }; if (emoji) m.reactions[uid] = emoji; else delete m.reactions[uid]; emit(); },
    async deleteMessage(m) {
      const i = messages.findIndex(x => x.id === m.id); if (i >= 0) messages.splice(i, 1);
      const f = folders.find(x => x.id === (m.albumFid || 'chat-photos')); if (f) { photos[f.id] = photos[f.id].filter(p => p.id !== m.id); syncFolder(f); }
      emit();
    },

    async ensureDateFolder(me, ms) { const f = dateFolder(me, ms); emit(); return f.id; },
    watchFolders(cb) { return watch(() => cb([...folders].sort((a, b) => b.createdAt - a.createdAt).map(f => ({ ...f })))); },
    async createFolder(me, name, at) { const id = newId(); folders.push({ id, name, uid: me.id, owner: me.name, count: 0, cover: null, createdAt: at || Date.now() }); emit(); return id; },
    async renameFolder(id, name) { folders.find(f => f.id === id).name = name; emit(); },
    async deleteFolder(f) { const i = folders.findIndex(x => x.id === f.id); if (i >= 0) folders.splice(i, 1); delete photos[f.id]; emit(); },
    watchPhotos(fid, cb) { return watch(() => cb([...(photos[fid] || [])].sort((a, b) => b.createdAt - a.createdAt))); },
    async uploadPhotos(me, fid, files, onProgress, times) {
      let done = 0;
      for (const file of files) {
        let err = null;
        try {
          const { full, thumb } = await prepareImage(file);
          (photos[fid] ||= []).push({ id: newId(), uid: me.id, name: me.name, url: URL.createObjectURL(full.blob), thumb: URL.createObjectURL(thumb.blob), createdAt: (times && times[done]) || Date.now() });
          syncFolder(folders.find(f => f.id === fid));
          emit();
        } catch (e) { err = e; }
        onProgress(++done, files.length, err);
      }
    },
    async deletePhoto(fid, p) {
      photos[fid] = (photos[fid] || []).filter(x => x.id !== p.id);
      syncFolder(folders.find(f => f.id === fid));
      emit();
    },
  };
}
