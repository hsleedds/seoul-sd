import { prepareImage, newId } from './util.js';
import { kakaoId, isMediaText } from './kakao.js';

const V = '10.12.2';
const B = `https://www.gstatic.com/firebasejs/${V}/`;
// 휴대폰 번호를 Firebase 로그인 아이디(이메일 형식)로 바꿀 때 쓰는 가상 도메인. 실제 메일은 가지 않습니다.
const DOMAIN = 'seoul-sd.app';
export const DEFAULT_PW = '000000';

export async function createApi(cfg) {
  const [{ initializeApp }, A, F, S] = await Promise.all([
    import(B + 'firebase-app.js'),
    import(B + 'firebase-auth.js'),
    import(B + 'firebase-firestore.js'),
    import(B + 'firebase-storage.js'),
  ]);
  const app = initializeApp(cfg);
  const auth = A.getAuth(app);
  await A.setPersistence(auth, A.browserLocalPersistence).catch(() => {});
  // 관리자가 회원 계정을 만들 때 쓰는 보조 로그인 창구 (메모리에만 유지)
  const app2 = initializeApp(cfg, 'member-register');
  const auth2 = A.getAuth(app2);
  await A.setPersistence(auth2, A.inMemoryPersistence).catch(() => {});
  const db = F.getFirestore(app);
  let fnMod = null, fns = null;
  const clean = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length)));
  const st = S.getStorage(app);

  const email = (phone) => `${phone}@${DOMAIN}`;
  const ms = (v) => (v && typeof v.toMillis === 'function') ? v.toMillis() : (v || Date.now());
  const mapDoc = (s) => {
    const d = s.data({ serverTimestamps: 'estimate' });
    if ('createdAt' in d) d.createdAt = ms(d.createdAt);
    if ('updatedAt' in d) d.updatedAt = ms(d.updatedAt);
    return { id: s.id, ...d };
  };
  const logErr = (e) => console.error(e);

  async function put(path, blob) {
    const r = S.ref(st, path);
    await S.uploadBytes(r, blob, { contentType: 'image/jpeg', cacheControl: 'public,max-age=31536000' });
    return S.getDownloadURL(r);
  }
  async function rm(path) {
    if (!path) return;
    try { await S.deleteObject(S.ref(st, path)); } catch (e) { /* 이미 없거나 권한 없음 */ }
  }
  async function storeImage(kind, uid, file) {
    const { full, thumb } = await prepareImage(file);
    const id = newId();
    const path = `${kind}/${uid}/${id}.jpg`, thumbPath = `${kind}/${uid}/${id}_t.jpg`;
    const [url, thumbUrl] = await Promise.all([put(path, full.blob), put(thumbPath, thumb.blob)]);
    return { id, url, thumb: thumbUrl, path, thumbPath, w: full.w, h: full.h };
  }

  const CHAT_FOLDER = 'chat-photos'; // 예전 버전에서 채팅 사진을 모으던 폴더
  const dayKeyOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  async function ensureChatFolder(me) {
    const fref = F.doc(db, 'folders', CHAT_FOLDER);
    if (!(await F.getDoc(fref)).exists()) {
      try {
        await F.setDoc(fref, { name: '채팅방 사진', uid: me.id, owner: me.name, count: 0, cover: null, createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp() });
      } catch (e) { logErr(e); } // 거의 동시에 다른 사람이 만든 경우
    }
    return fref;
  }

  // 날짜 폴더: 날짜마다 하나(ID: d-2026-12-02). 누가 올리든 같은 날 사진은 이 폴더로 모임
  async function ensureDateFolder(me, ms) {
    const d = new Date(ms);
    const p2 = (n) => String(n).padStart(2, '0');
    const key = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
    const id = 'd-' + key;
    const ref = F.doc(db, 'folders', id);
    if (!(await F.getDoc(ref)).exists()) {
      try {
        await F.setDoc(ref, {
          name: `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`, dateKey: key, uid: me.id, owner: me.name, count: 0, cover: null,
          createdAt: F.Timestamp.fromMillis(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).getTime()), updatedAt: F.serverTimestamp(),
        });
      } catch (e) { logErr(e); } // 거의 동시에 다른 사람이 만든 경우
    }
    return id;
  }

  return {
    demo: false,
    ensureDateFolder,

    // ── 로그인 ──
    onAuth(cb) { return A.onAuthStateChanged(auth, (u) => cb(u ? { uid: u.uid, phone: (u.email || '').split('@')[0] } : null)); },
    signIn: (phone, pw) => A.signInWithEmailAndPassword(auth, email(phone), pw),
    signOut: () => A.signOut(auth),
    async changePassword(oldPw, newPw) {
      const u = auth.currentUser;
      await A.reauthenticateWithCredential(u, A.EmailAuthProvider.credential(u.email, oldPw));
      await A.updatePassword(u, newPw);
      await F.updateDoc(F.doc(db, 'users', u.uid), { mustChangePw: false });
    },

    // ── 회원 ──
    watchMe(uid, cb) {
      return F.onSnapshot(F.doc(db, 'users', uid), (s) => cb(s.exists() ? mapDoc(s) : null), (e) => { logErr(e); cb({ __error: e.code || e.message || 'unknown' }); });
    },
    watchMembers(cb) { return F.onSnapshot(F.collection(db, 'users'), (s) => cb(s.docs.map(mapDoc)), logErr); },
    // 처음 한 번: 관리자 본인 정보 만들기 (보안 규칙에 등록된 관리자 번호만 가능)
    async setupAdmin(name, birth) {
      const u = auth.currentUser;
      await F.setDoc(F.doc(db, 'users', u.uid), {
        name, phone: u.email.split('@')[0], birth: birth || '', photo: null, photoPath: null,
        status: 'approved', role: 'admin', mustChangePw: false, createdAt: F.serverTimestamp(),
      });
    },
    // 관리자가 회원 등록: 보조 로그인 창구로 계정을 만들어 관리자 로그인이 풀리지 않게 함
    async registerMember({ name, phone, birth }, photoFile) {
      const c = await A.createUserWithEmailAndPassword(auth2, email(phone), DEFAULT_PW);
      const uid = c.user.uid;
      await A.signOut(auth2).catch(() => {});
      await F.setDoc(F.doc(db, 'users', uid), {
        name, phone, birth: birth || '', photo: null, photoPath: null,
        status: 'approved', role: 'member', mustChangePw: true, createdAt: F.serverTimestamp(),
      });
      if (photoFile) await this.setPhoto(uid, photoFile, null);
      return uid;
    },
    updateMember: (uid, fields) => F.updateDoc(F.doc(db, 'users', uid), fields),
    setStatus: (uid, status) => F.updateDoc(F.doc(db, 'users', uid), { status }),
    async setPhoto(uid, file, oldPath) {
      const { thumb } = await prepareImage(file, 640);
      const path = `avatars/${uid}/${newId()}.jpg`;
      const url = await put(path, thumb.blob);
      await F.updateDoc(F.doc(db, 'users', uid), { photo: url, photoPath: path });
      if (oldPath) await rm(oldPath);
    },

    // ── 채팅 ──
    watchMessages(cb, max = 300) {
      const q = F.query(F.collection(db, 'messages'), F.orderBy('createdAt', 'desc'), F.limit(max));
      return F.onSnapshot(q, (s) => cb(s.docs.map(mapDoc).reverse()), logErr);
    },
    // extra: { replyTo: {id,name,text,type}, mentions: [uid] }
    sendText: (me, text, extra = {}) => F.addDoc(F.collection(db, 'messages'), {
      uid: me.id, name: me.name, type: 'text', text: text.slice(0, 2000), ...clean(extra), createdAt: F.serverTimestamp(),
    }),
    sendImage(me, file, extra) { return this.sendImages(me, [file], extra); },
    // 사진 여러 장을 말풍선 하나로 묶어 보냄. 각 사진은 사진첩의 오늘 날짜 폴더에도 들어감
    async sendImages(me, files, extra = {}, onProgress) {
      const imgs = [];
      let lastErr = null;
      for (const file of files) {
        try { imgs.push(await storeImage('chat', me.id, file)); } catch (e) { logErr(e); lastErr = e; }
        onProgress?.(imgs.length, files.length);
      }
      if (!imgs.length) { const e = new Error(`사진을 올리지 못했습니다 (${lastErr?.code || lastErr?.message || '알 수 없음'})`); throw e; }
      const id = newId();
      const fid = 'd-' + dayKeyOf(Date.now());
      const pick = (g) => ({ url: g.url, thumb: g.thumb, path: g.path, thumbPath: g.thumbPath, w: g.w, h: g.h });
      const body = imgs.length === 1 ? { type: 'image', ...pick(imgs[0]) } : { type: 'images', images: imgs.map(pick) };
      await F.setDoc(F.doc(db, 'messages', id), { uid: me.id, name: me.name, albumFid: fid, ...body, ...clean(extra), createdAt: F.serverTimestamp() });
      try {
        await ensureDateFolder(me, Date.now());
        const fref = F.doc(db, 'folders', fid);
        for (let i = 0; i < imgs.length; i++) {
          const g = imgs[i];
          await F.setDoc(F.doc(db, 'folders', fid, 'photos', imgs.length === 1 ? id : `${id}_${i}`), {
            uid: me.id, name: me.name, url: g.url, thumb: g.thumb, w: g.w, h: g.h, fromChat: true, createdAt: F.serverTimestamp(),
          });
        }
        await F.updateDoc(fref, { count: F.increment(imgs.length), cover: imgs[imgs.length - 1].thumb, updatedAt: F.serverTimestamp() });
      } catch (e) { logErr(e); }
    },
    // 동영상·파일·음성: 원본 그대로 올림 (최대 100MB)
    async sendFile(me, file, kind, extra = {}, meta = {}, onProgress) {
      const id = newId();
      const safe = (file.name || 'file').replace(/[^\w.\-가-힣]+/g, '_').slice(-60);
      const path = `files/${me.id}/${id}-${safe}`;
      const r = S.ref(st, path);
      const task = S.uploadBytesResumable(r, file, { contentType: file.type || 'application/octet-stream' });
      await new Promise((res, rej) => task.on('state_changed', (s) => onProgress?.(s.bytesTransferred, s.totalBytes), rej, res));
      const url = await S.getDownloadURL(r);
      await F.setDoc(F.doc(db, 'messages', id), {
        uid: me.id, name: me.name, type: kind, url, path, fileName: file.name || safe, size: file.size, mime: file.type || '',
        ...meta, ...clean(extra), createdAt: F.serverTimestamp(),
      });
    },
    sendSticker: (me, sticker, label, extra = {}) => F.addDoc(F.collection(db, 'messages'), {
      uid: me.id, name: me.name, type: 'sticker', sticker, text: `(이모티콘) ${label}`, ...clean(extra), createdAt: F.serverTimestamp(),
    }),
    sendPoll: (me, poll) => F.addDoc(F.collection(db, 'messages'), {
      uid: me.id, name: me.name, type: 'poll', question: poll.question, options: poll.options, multi: !!poll.multi, votes: {}, createdAt: F.serverTimestamp(),
    }),
    vote: (msgId, uid, picks) => F.updateDoc(F.doc(db, 'messages', msgId), { ['votes.' + uid]: picks && picks.length ? picks : F.deleteField() }),
    closePoll: (msgId) => F.updateDoc(F.doc(db, 'messages', msgId), { closed: true }),
    // 공지: meta/notice 문서 하나
    watchNotice(cb) { return F.onSnapshot(F.doc(db, 'meta', 'notice'), (s) => cb(s.exists() ? mapDoc(s) : null), logErr); },
    setNotice: (me, msg) => msg
      ? F.setDoc(F.doc(db, 'meta', 'notice'), { msgId: msg.id, text: (msg.text || msg.question || '').slice(0, 300), author: msg.name, by: me.name, createdAt: F.serverTimestamp() })
      : F.deleteDoc(F.doc(db, 'meta', 'notice')),
    // 검색용: 대화 전체 한 번 읽기
    async allMessages() {
      const s = await F.getDocs(F.query(F.collection(db, 'messages'), F.orderBy('createdAt', 'asc')));
      return s.docs.map(mapDoc);
    },
    // 링크 미리보기 (서버 기능 linkPreview). 서버가 아직 없으면 null
    async linkPreview(url) {
      try {
        if (!fnMod) {
          fnMod = await import(B + 'firebase-functions.js');
          fns = fnMod.getFunctions(app, 'asia-northeast3');
        }
        const r = await fnMod.httpsCallable(fns, 'linkPreview', { timeout: 10000 })({ url });
        return r.data || null;
      } catch (e) { return null; }
    },
    // 푸시 알림 켜기: 이 기기의 알림 토큰을 내 정보에 저장
    async enablePush(me, vapidKey) {
      const M = await import(B + 'firebase-messaging.js');
      if (!(await M.isSupported())) { const e = new Error('unsupported'); e.code = 'push/unsupported'; throw e; }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { const e = new Error('denied'); e.code = 'push/denied'; throw e; }
      const reg = await navigator.serviceWorker.ready;
      const token = await M.getToken(M.getMessaging(app), { vapidKey, serviceWorkerRegistration: reg });
      await F.updateDoc(F.doc(db, 'users', me.id), { fcmTokens: F.arrayUnion(token), muted: false });
      M.onMessage(M.getMessaging(app), () => {}); // 앱을 보고 있을 때는 알림창을 띄우지 않음
      return token;
    },
    setMuted: (me, muted) => F.updateDoc(F.doc(db, 'users', me.id), { muted }),
    // 카카오톡에서 가져온 대화: 관리자 이름으로 저장하고 원래 보낸 사람은 fromUid/name에 기록
    async importMessages(me, items, onProgress) {
      if (!items.length) return 0;
      const first = await F.getDoc(F.doc(db, 'messages', kakaoId(items[0])));
      const lastOne = await F.getDoc(F.doc(db, 'messages', kakaoId(items[items.length - 1])));
      if (first.exists() && lastOne.exists()) { const e = new Error('이미 가져온 대화입니다'); e.code = 'already'; throw e; }
      let done = 0;
      for (let i = 0; i < items.length; i += 400) {
        const batch = F.writeBatch(db);
        for (const x of items.slice(i, i + 400)) {
          batch.set(F.doc(db, 'messages', kakaoId(x)), {
            uid: me.id, fromUid: x.fromUid || null, name: x.displayName || x.name, kakaoName: x.name,
            type: 'text', text: x.text.slice(0, 2000), media: isMediaText(x.text), imported: true,
            createdAt: F.Timestamp.fromMillis(x.ts),
          });
        }
        try { await batch.commit(); }
        catch (e) {
          // 일부가 이미 있으면(예전에 가져온 부분) 한 개씩 다시 시도하지 않고 다음 묶음으로
          if (e.code !== 'permission-denied') throw e;
        }
        done = Math.min(items.length, i + 400);
        onProgress(done, items.length);
      }
      return done;
    },
    // 카톡 사진을 원래 대화 자리에 넣고, 사진첩 "채팅방 사진" 폴더에도 넣음
    async importKakaoPhotos(me, jobs, onProgress) {
      const total = jobs.reduce((n, j) => n + j.files.length, 0);
      let done = 0, added = 0;
      for (const j of jobs) {
        if (j.deletePlaceholder) {
          try {
            const s = await F.getDocs(F.query(F.collection(db, 'messages'), F.where('createdAt', '==', F.Timestamp.fromMillis(j.ts))));
            for (const d of s.docs) { const x = d.data(); if (x.imported && x.media && x.kakaoName === j.kakaoName) await F.deleteDoc(d.ref); }
          } catch (e) { logErr(e); }
        }
        const fid = await ensureDateFolder(me, j.ts);
        const fref = F.doc(db, 'folders', fid);
        for (let k = 0; k < j.files.length; k++) {
          const file = j.files[k];
          const id = 'kp' + file.name.replace(/\.[^.]+$/, '').slice(0, 40);
          try {
            if (!(await F.getDoc(F.doc(db, 'messages', id))).exists()) {
              const img = await storeImage('photos', me.id, file);
              const ts = F.Timestamp.fromMillis(j.ts + k);
              await F.setDoc(F.doc(db, 'messages', id), {
                uid: me.id, fromUid: j.fromUid || null, name: j.displayName, kakaoName: j.kakaoName,
                type: 'image', albumFid: fid, url: img.url, thumb: img.thumb, path: img.path, thumbPath: img.thumbPath, w: img.w, h: img.h, imported: true, createdAt: ts,
              });
              await F.setDoc(F.doc(db, 'folders', fid, 'photos', id), {
                uid: me.id, name: j.displayName, url: img.url, thumb: img.thumb, w: img.w, h: img.h, fromChat: true, createdAt: ts,
              });
              await F.updateDoc(fref, { count: F.increment(1), cover: img.thumb, updatedAt: F.serverTimestamp() });
              added++;
            }
          } catch (e) { logErr(e); }
          onProgress(++done, total);
        }
      }
      return added;
    },
    // 이모지 반응: reactions.{내 uid} = 이모지 (취소하면 지움)
    react: (msgId, uid, emoji) => F.updateDoc(F.doc(db, 'messages', msgId), { ['reactions.' + uid]: emoji || F.deleteField() }),
    async deleteMessage(m) {
      await F.deleteDoc(F.doc(db, 'messages', m.id));
      if (m.type === 'image' || m.type === 'images') {
        const ids = m.type === 'images' ? m.images.map((_, i) => `${m.id}_${i}`) : [m.id];
        const afid = m.albumFid || CHAT_FOLDER;
        for (const pid of ids) {
          try {
            const pref = F.doc(db, 'folders', afid, 'photos', pid);
            if ((await F.getDoc(pref)).exists()) {
              await F.deleteDoc(pref);
              await F.updateDoc(F.doc(db, 'folders', afid), { count: F.increment(-1), updatedAt: F.serverTimestamp() });
            }
          } catch (e) { logErr(e); }
        }
      }
      for (const g of m.images || []) { await rm(g.path); await rm(g.thumbPath); }
      await rm(m.path); await rm(m.thumbPath);
    },

    // ── 일정 ──
    // ── 회비 장부 ── meta/ledger: 시작 잔액, ledger/{id}: 입출금 기록
    watchLedger(cb) {
      let start = null, list = [];
      const u1 = F.onSnapshot(F.doc(db, 'meta', 'ledger'), (s) => { start = s.exists() ? mapDoc(s) : null; cb(start, list); }, logErr);
      const u2 = F.onSnapshot(F.query(F.collection(db, 'ledger'), F.orderBy('date')), (s) => { list = s.docs.map(mapDoc); cb(start, list); }, logErr);
      return () => { u1(); u2(); };
    },
    setLedgerStart: (me, amount, date) => F.setDoc(F.doc(db, 'meta', 'ledger'), { amount, date, by: me.name, updatedAt: F.serverTimestamp() }),
    async saveLedger(me, id, entry, receiptFile, oldReceipt) {
      const data = { ...entry };
      if (receiptFile) {
        const img = await storeImage('photos', me.id, receiptFile);
        data.receipt = { url: img.url, thumb: img.thumb, path: img.path, thumbPath: img.thumbPath };
        if (oldReceipt) { await rm(oldReceipt.path); await rm(oldReceipt.thumbPath); }
      }
      if (id) await F.updateDoc(F.doc(db, 'ledger', id), { ...data, updatedAt: F.serverTimestamp() });
      else await F.addDoc(F.collection(db, 'ledger'), { ...data, uid: me.id, by: me.name, createdAt: F.serverTimestamp() });
    },
    async deleteLedger(e) {
      await F.deleteDoc(F.doc(db, 'ledger', e.id));
      if (e.receipt) { await rm(e.receipt.path); await rm(e.receipt.thumbPath); }
    },
    // 한 번만 올라가는 자동 메시지 (예: 생일 축하). 같은 id가 있으면 건너뜀
    async postSystemOnce(me, id, data) {
      const ref = F.doc(db, 'messages', id);
      if ((await F.getDoc(ref)).exists()) return false;
      await F.setDoc(ref, { uid: me.id, name: 'SD', type: 'system', ...data, createdAt: F.serverTimestamp() });
      return true;
    },
    async messagesBetween(a, b, max = 30) {
      const q = F.query(F.collection(db, 'messages'), F.where('createdAt', '>=', F.Timestamp.fromMillis(a)), F.where('createdAt', '<', F.Timestamp.fromMillis(b)), F.orderBy('createdAt'), F.limit(max));
      return (await F.getDocs(q)).docs.map(mapDoc);
    },
    async getPhotos(fid) {
      return (await F.getDocs(F.query(F.collection(db, 'folders', fid, 'photos'), F.orderBy('createdAt')))).docs.map(mapDoc);
    },
    watchEvents(cb) {
      const q = F.query(F.collection(db, 'events'), F.orderBy('date'));
      return F.onSnapshot(q, (s) => cb(s.docs.map(mapDoc)), logErr);
    },
    addEvent: (me, d) => F.addDoc(F.collection(db, 'events'), { ...d, uid: me.id, owner: me.name, createdAt: F.serverTimestamp() }),
    updateEvent: (id, d) => F.updateDoc(F.doc(db, 'events', id), d),
    deleteEvent: (id) => F.deleteDoc(F.doc(db, 'events', id)),

    // ── 사진첩 ──
    watchFolders(cb) {
      const q = F.query(F.collection(db, 'folders'), F.orderBy('createdAt', 'desc'));
      return F.onSnapshot(q, (s) => cb(s.docs.map(mapDoc)), logErr);
    },
    async createFolder(me, name, at) {
      const ref = await F.addDoc(F.collection(db, 'folders'), {
        name, uid: me.id, owner: me.name, count: 0, cover: null,
        createdAt: at ? F.Timestamp.fromMillis(at) : F.serverTimestamp(), updatedAt: F.serverTimestamp(),
      });
      return ref.id;
    },
    renameFolder: (id, name) => F.updateDoc(F.doc(db, 'folders', id), { name }),
    async deleteFolder(f) {
      const s = await F.getDocs(F.collection(db, 'folders', f.id, 'photos'));
      for (const d of s.docs) {
        const p = d.data();
        await rm(p.path); await rm(p.thumbPath);
        await F.deleteDoc(d.ref);
      }
      await F.deleteDoc(F.doc(db, 'folders', f.id));
    },
    watchPhotos(fid, cb) {
      const q = F.query(F.collection(db, 'folders', fid, 'photos'), F.orderBy('createdAt', 'desc'));
      return F.onSnapshot(q, (s) => cb(s.docs.map(mapDoc)), logErr);
    },
    async uploadPhotos(me, fid, files, onProgress, times) {
      let done = 0;
      for (const file of files) {
        let err = null;
        try {
          const img = await storeImage('photos', me.id, file);
          await F.setDoc(F.doc(db, 'folders', fid, 'photos', img.id), {
            uid: me.id, name: me.name, url: img.url, thumb: img.thumb,
            path: img.path, thumbPath: img.thumbPath, w: img.w, h: img.h,
            createdAt: times && times[done] ? F.Timestamp.fromMillis(times[done]) : F.serverTimestamp(),
          });
          await F.updateDoc(F.doc(db, 'folders', fid), {
            count: F.increment(1), cover: img.thumb, updatedAt: F.serverTimestamp(),
          });
        } catch (e) { err = e; logErr(e); }
        onProgress(++done, files.length, err);
      }
    },
    async deletePhoto(fid, p) {
      await F.deleteDoc(F.doc(db, 'folders', fid, 'photos', p.id));
      await rm(p.path); await rm(p.thumbPath);
      const s = await F.getDocs(F.query(F.collection(db, 'folders', fid, 'photos'), F.orderBy('createdAt', 'desc'), F.limit(1)));
      await F.updateDoc(F.doc(db, 'folders', fid), {
        count: F.increment(-1), cover: s.empty ? null : s.docs[0].data().thumb, updatedAt: F.serverTimestamp(),
      });
    },
  };
}
