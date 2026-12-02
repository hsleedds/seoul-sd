// 아주 작은 zip 풀기: 폰 브라우저에 들어 있는 압축 해제 기능(DecompressionStream)을 씀. 외부 라이브러리 없음.
// 일반 압축(deflate)과 무압축(store)을 지원합니다.

const u16 = (v, o) => v.getUint16(o, true);
const u32 = (v, o) => v.getUint32(o, true);

async function inflateRaw(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', txt: 'text/plain' };

export const isZip = (f) => /\.zip$/i.test(f.name) || /zip/.test(f.type);

// zip 파일 → File 목록 (폴더 경로는 떼고 파일 이름만)
export async function readZip(file, onProgress) {
  if (typeof DecompressionStream === 'undefined') throw new Error('이 브라우저는 압축 풀기를 지원하지 않습니다. 크롬이나 사파리를 최신으로 업데이트해 주세요.');
  const buf = await file.arrayBuffer();
  const v = new DataView(buf);
  // 끝에서 중앙 디렉터리 끝 표시(0x06054b50) 찾기
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
    if (u32(v, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('압축파일을 읽을 수 없습니다');
  const count = u16(v, eocd + 10);
  let p = u32(v, eocd + 16);
  const dec = new TextDecoder('utf-8');
  const out = [];
  for (let n = 0; n < count; n++) {
    if (u32(v, p) !== 0x02014b50) break;
    const method = u16(v, p + 10);
    const csize = u32(v, p + 20);
    const nameLen = u16(v, p + 28), extraLen = u16(v, p + 30), cmtLen = u16(v, p + 32);
    const local = u32(v, p + 42);
    const name = dec.decode(new Uint8Array(buf, p + 46, nameLen));
    p += 46 + nameLen + extraLen + cmtLen;
    if (name.endsWith('/') || /(^|\/)(__MACOSX|\.)/.test(name)) continue; // 폴더·숨김 파일 건너뜀
    const lNameLen = u16(v, local + 26), lExtraLen = u16(v, local + 28);
    const start = local + 30 + lNameLen + lExtraLen;
    const raw = new Uint8Array(buf, start, csize);
    let data;
    if (method === 0) data = raw;
    else if (method === 8) data = await inflateRaw(raw);
    else continue;
    const base = name.split('/').pop();
    const ext = (base.split('.').pop() || '').toLowerCase();
    out.push(new File([data], base, { type: MIME[ext] || 'application/octet-stream' }));
    onProgress?.(n + 1, count);
  }
  return out;
}
