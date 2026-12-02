export function newId() {
  const r = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID().replace(/-/g, '')
    : Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  return r.slice(0, 20);
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('이미지를 읽을 수 없습니다')); };
    img.src = url;
  });
}

async function resize(img, maxSide, quality) {
  const W = img.naturalWidth, H = img.naturalHeight;
  const r = Math.min(1, maxSide / Math.max(W, H));
  const w = Math.max(1, Math.round(W * r)), h = Math.max(1, Math.round(H * r));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  const blob = await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('이미지 변환 실패')), 'image/jpeg', quality));
  c.width = c.height = 0; // iOS 메모리 해제
  return { blob, w, h };
}

// 휴대폰 원본(수 MB)을 긴 변 2560px 사진 + 480px 미리보기로 줄여 저장 공간과 데이터를 아낍니다.
export async function prepareImage(file, thumbSide = 480) {
  const { img, url } = await loadImage(file);
  try {
    const full = await resize(img, 2560, 0.86);
    const thumb = await resize(img, thumbSide, 0.82);
    return { full, thumb };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// 사진 파일(JPEG) 안의 "찍은 날짜"(EXIF DateTimeOriginal)를 읽음. 없으면 파일 날짜.
export async function readTakenAt(file) {
  try {
    const buf = await file.slice(0, 256 * 1024).arrayBuffer();
    const v = new DataView(buf);
    if (v.byteLength > 4 && v.getUint16(0) === 0xFFD8) {
      let p = 2;
      while (p < v.byteLength - 10) {
        const marker = v.getUint16(p), len = v.getUint16(p + 2);
        if (marker === 0xFFE1 && v.getUint32(p + 4) === 0x45786966) {
          const t = p + 10, le = v.getUint16(t) === 0x4949;
          const g16 = (o) => v.getUint16(t + o, le), g32 = (o) => v.getUint32(t + o, le);
          const ifd = (off) => {
            const n = g16(off), r = {};
            for (let i = 0; i < n; i++) { const e = off + 2 + i * 12; r[g16(e)] = { count: g32(e + 4), val: g32(e + 8), at: e + 8 }; }
            return r;
          };
          const str = (en) => { const o = en.count > 4 ? en.val : en.at; let s = ''; for (let i = 0; i < en.count - 1; i++) s += String.fromCharCode(v.getUint8(t + o + i)); return s; };
          const ifd0 = ifd(g32(4));
          let s = null;
          if (ifd0[0x8769]) { const ex = ifd(ifd0[0x8769].val); s = ex[0x9003] ? str(ex[0x9003]) : ex[0x9004] ? str(ex[0x9004]) : null; }
          if (!s && ifd0[0x0132]) s = str(ifd0[0x0132]);
          const m = s && s.match(/(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
          if (m && +m[1] > 1990) return new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
          break;
        }
        if ((marker & 0xFF00) !== 0xFF00) break;
        p += 2 + len;
      }
    }
  } catch (e) { /* 날짜를 못 읽으면 파일 날짜 사용 */ }
  return file.lastModified || Date.now();
}
