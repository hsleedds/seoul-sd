// 카카오톡 "대화 내용 내보내기(텍스트)" 파일을 메시지 목록으로 바꿉니다.
// 갤럭시(안드로이드)·아이폰·PC 형식을 모두 읽습니다.

const AMPM = (ap, h) => {
  h = +h;
  if (/오후|PM/i.test(ap)) return h === 12 ? 12 : h + 12;
  return h === 12 ? 0 : h;
};
const ms = (y, mo, d, ap, h, mi) => new Date(+y, +mo - 1, +d, AMPM(ap, h), +mi).getTime();

// 갤럭시: 2019년 1월 9일 오후 2:56, 이름 : 내용
const RE_ANDROID = /^(\d{4})년 (\d{1,2})월 (\d{1,2})일 (오전|오후) (\d{1,2}):(\d{2}), (.+?) : (.*)$/;
const RE_ANDROID_SYS = /^(\d{4})년 (\d{1,2})월 (\d{1,2})일 (오전|오후) (\d{1,2}):(\d{2})(, .*)?$/;
// 아이폰: 2019. 1. 9. 오후 2:56, 이름 : 내용
const RE_IOS = /^(\d{4})\. (\d{1,2})\. (\d{1,2})\.? (오전|오후) (\d{1,2}):(\d{2}), (.+?) : (.*)$/;
const RE_IOS_SYS = /^(\d{4})\. (\d{1,2})\. (\d{1,2})\.? (오전|오후) (\d{1,2}):(\d{2})(, .*)?$/;
// PC: --------------- 2019년 1월 9일 수요일 --------------- / [이름] [오후 2:56] 내용
const RE_PC_DAY = /^-+ (\d{4})년 (\d{1,2})월 (\d{1,2})일 .*-+$/;
const RE_PC = /^\[(.+?)\] \[(오전|오후) (\d{1,2}):(\d{2})\] (.*)$/;

export const isMediaText = (t) => /^(사진|이모티콘|동영상|음성메시지|사진 \d+장|동영상 \d+개)$/.test(t.trim()) || /^파일: /.test(t.trim());

// "모든 메시지 저장"으로 받은 파일에는 사진 자리에 파일 이름이 적혀 있음 → 사진 목록(files)으로 옮기고
// 글자는 "텍스트만 저장" 파일과 똑같이 "사진" / "사진 N장"으로 맞춤 (같은 메시지는 같은 ID가 되도록)
const FILE_RE = /[0-9a-f]{32,}\.(?:jpe?g|png|gif|webp|heic)/gi;
const UNREAD_RE = /^<(사진|동영상|이모티콘|음성메시지|파일)(?: \d+[장개])? 읽지 않음>$/;
function normalize(x) {
  const lines = x.text.split('\n').map((l) => l.trim()).filter(Boolean);
  const isFile = (l) => new RegExp('^' + FILE_RE.source + '$', 'i').test(l);
  if (lines.length && lines.every((l) => isFile(l) || UNREAD_RE.test(l))) {
    const files = lines.filter(isFile);
    const kinds = lines.map((l) => (isFile(l) ? '사진' : l.match(UNREAD_RE)[1]));
    if (files.length) x.files = files;
    const kind = kinds.every((w) => w === kinds[0]) ? kinds[0] : '사진';
    x.text = lines.length > 1 && kind === '사진' ? `사진 ${lines.length}장` : kind;
  }
  return x;
}

export function parseKakao(raw) {
  const lines = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let cur = null;
  let pcDay = null;
  const push = (m) => { if (cur) out.push(cur); cur = m; };
  for (const line of lines) {
    let m;
    if ((m = line.match(RE_ANDROID)) || (m = line.match(RE_IOS))) {
      push({ ts: ms(m[1], m[2], m[3], m[4], m[5], m[6]), name: m[7].trim(), text: m[8] });
      continue;
    }
    if ((m = line.match(RE_PC_DAY))) { push(null); pcDay = [m[1], m[2], m[3]]; continue; }
    if (pcDay && (m = line.match(RE_PC))) {
      push({ ts: ms(pcDay[0], pcDay[1], pcDay[2], m[2], m[3], m[4]), name: m[1].trim(), text: m[5] });
      continue;
    }
    // 날짜 구분선·입장/초대 안내 줄은 건너뜀
    if (RE_ANDROID_SYS.test(line) || RE_IOS_SYS.test(line)) { push(null); continue; }
    if (cur) cur.text += '\n' + line; // 여러 줄 메시지
  }
  push(null);
  const msgs = out.map((x) => normalize({ ...x, text: x.text.replace(/\s+$/, '') })).filter((x) => x.text);
  // 같은 분에 보낸 메시지 순서를 지키려고 1초씩 차이를 줌
  let last = 0;
  for (const x of msgs) { if (x.ts <= last) x.ts = last + 1000; last = x.ts; }
  const counts = new Map();
  for (const x of msgs) counts.set(x.name, (counts.get(x.name) || 0) + 1);
  const names = [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
  return { messages: msgs, names };
}

// 같은 메시지를 두 번 가져오지 않도록 쓰는 고정 ID
export function kakaoId(x) {
  let h1 = 0x811c9dc5, h2 = 0x1b873593;
  const s = x.name + '\u0001' + x.text;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
  }
  return 'k' + x.ts.toString(36) + h1.toString(36) + h2.toString(36);
}
