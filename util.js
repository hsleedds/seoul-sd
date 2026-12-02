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
