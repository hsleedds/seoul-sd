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
      return F.onSnapshot(F.doc(db, 'users', uid), (s) => cb(s.exists() ? mapDoc(s) : null), (e) => { logErr(e); cb(null); });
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
    sendText: (me, text) => F.addDoc(F.collection(db, 'messages'), {
      uid: me.id, name: me.name, type: 'text', text: text.slice(0, 2000), createdAt: F.serverTimestamp(),
    }),
    async sendImage(me, file) {
      const img = await storeImage('chat', me.id, file);
      const id = newId();
      await F.setDoc(F.doc(db, 'messages', id), {
        uid: me.id, name: me.name, type: 'image', albumFid: 'd-' + dayKeyOf(Date.now()),
        url: img.url, thumb: img.thumb, path: img.path, thumbPath: img.thumbPath, w: img.w, h: img.h,
        createdAt: F.serverTimestamp(),
      });
      // 사진첩의 오늘 날짜 폴더에도 자동으로 넣음 (파일은 채팅 것을 같이 씀)
      try {
        const fid = await ensureDateFolder(me, Date.now());
        const fref = F.doc(db, 'folders', fid);
        await F.setDoc(F.doc(db, 'folders', fid, 'photos', id), {
          uid: me.id, name: me.name, url: img.url, thumb: img.thumb, w: img.w, h: img.h, fromChat: true, createdAt: F.serverTimestamp(),
        });
        await F.updateDoc(fref, { count: F.increment(1), cover: img.thumb, updatedAt: F.serverTimestamp() });
      } catch (e) { logErr(e); }
    },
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
      if (m.type === 'image') {
        try {
          const afid = m.albumFid || CHAT_FOLDER;
          const pref = F.doc(db, 'folders', afid, 'photos', m.id);
          if ((await F.getDoc(pref)).exists()) {
            await F.deleteDoc(pref);
            await F.updateDoc(F.doc(db, 'folders', afid), { count: F.increment(-1), updatedAt: F.serverTimestamp() });
          }
        } catch (e) { logErr(e); }
      }
      await rm(m.path); await rm(m.thumbPath);
    },

    // ── 일정 ──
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
