/**
 * 서울치대 SD — Firebase Cloud Functions
 *
 *  - notifyNewMessage : 새 채팅 메시지가 생기면 다른 회원들에게 웹 푸시 알림 발송
 *  - linkPreview      : 링크 미리보기(제목/설명/이미지) 가져오기 (callable)
 *
 * Node 20, firebase-functions v2 API, firebase-admin v12. 모든 함수는 asia-northeast3(서울).
 */
'use strict';

const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');

const { setGlobalOptions } = require('firebase-functions/v2');
const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const logger = require('firebase-functions/logger');

const admin = require('firebase-admin');
const { FieldValue } = require('firebase-admin/firestore');

admin.initializeApp();
const db = admin.firestore();

const REGION = 'asia-northeast3';
setGlobalOptions({ region: REGION, maxInstances: 10 });

const APP_URL = 'https://hsleedds.github.io/seoul-sd/';
const ICON_URL = 'https://hsleedds.github.io/seoul-sd/icons/icon-192.png';

/* ------------------------------------------------------------------ */
/* 1. 새 메시지 푸시 알림                                              */
/* ------------------------------------------------------------------ */

function truncate(str, max) {
  const chars = Array.from(String(str || '').replace(/\s+/g, ' ').trim());
  return chars.length > max ? chars.slice(0, max).join('') + '…' : chars.join('');
}

function bodyFor(data) {
  switch (data.type) {
    case 'text': {
      const t = truncate(data.text, 100);
      return t || '메시지를 보냈습니다';
    }
    case 'image':
    case 'images':
      return '사진을 보냈습니다';
    case 'video':
      return '동영상을 보냈습니다';
    case 'file':
      return '파일을 보냈습니다';
    case 'voice':
      return '음성 메시지를 보냈습니다';
    case 'sticker':
      return '이모티콘을 보냈습니다';
    case 'poll':
      return '투표: ' + truncate(data.question, 90);
    default:
      return data.text ? truncate(data.text, 100) : '새 메시지';
  }
}

exports.notifyNewMessage = onDocumentCreated(
  { document: 'messages/{id}', region: REGION, retry: false },
  async (event) => {
    const snap = event.data;
    if (!snap) return;
    const data = snap.data() || {};
    const msgId = event.params.id;

    if (data.imported === true) return; // 카톡 가져오기 메시지는 알림 없음

    const authorUid = data.fromUid || data.uid || '';
    const mentions = Array.isArray(data.mentions) ? data.mentions : [];

    const usersSnap = await db.collection('users').where('status', '==', 'approved').get();

    // token -> Set(uid)  (같은 토큰이 여러 사용자에 있어도 한 번만 발송)
    const tokenOwners = new Map();
    usersSnap.forEach((doc) => {
      const uid = doc.id;
      if (uid === authorUid || uid === data.uid) return;
      const u = doc.data() || {};
      if (u.muted === true && !mentions.includes(uid)) return;
      const tokens = Array.isArray(u.fcmTokens) ? u.fcmTokens : [];
      for (const t of tokens) {
        if (typeof t !== 'string' || !t) continue;
        if (!tokenOwners.has(t)) tokenOwners.set(t, new Set());
        tokenOwners.get(t).add(uid);
      }
    });

    const allTokens = Array.from(tokenOwners.keys());
    if (allTokens.length === 0) return;

    const title = truncate(data.name || '서울치대 SD', 40);
    const body = bodyFor(data);

    const deadByUid = new Map(); // uid -> [token]
    let success = 0;
    let failure = 0;

    for (let i = 0; i < allTokens.length; i += 500) {
      const tokens = allTokens.slice(i, i + 500);
      let resp;
      try {
        resp = await admin.messaging().sendEachForMulticast({
          tokens,
          data: { msgId: String(msgId) },
          webpush: {
            headers: { Urgency: 'high', TTL: '86400' },
            notification: {
              title,
              body,
              icon: ICON_URL,
              badge: ICON_URL,
              tag: 'sd-chat',
              renotify: true,
            },
            fcmOptions: { link: APP_URL },
          },
        });
      } catch (err) {
        logger.error('sendEachForMulticast failed', err);
        continue;
      }
      success += resp.successCount;
      failure += resp.failureCount;
      resp.responses.forEach((r, idx) => {
        if (r.success) return;
        const code = r.error && r.error.code;
        if (
          code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token'
        ) {
          const tok = tokens[idx];
          for (const uid of tokenOwners.get(tok) || []) {
            if (!deadByUid.has(uid)) deadByUid.set(uid, []);
            deadByUid.get(uid).push(tok);
          }
        } else if (r.error) {
          logger.warn('push error', code, r.error.message);
        }
      });
    }

    if (deadByUid.size) {
      await Promise.all(
        Array.from(deadByUid.entries()).map(([uid, toks]) =>
          db
            .collection('users')
            .doc(uid)
            .update({ fcmTokens: FieldValue.arrayRemove(...toks) })
            .catch((e) => logger.warn('token cleanup failed', uid, e.message))
        )
      );
    }

    logger.info('notifyNewMessage', { msgId, tokens: allTokens.length, success, failure, removedUsers: deadByUid.size });
  }
);

/* ------------------------------------------------------------------ */
/* 2. 링크 미리보기                                                    */
/* ------------------------------------------------------------------ */

const CACHE_OK_MS = 7 * 24 * 60 * 60 * 1000; // 성공: 7일
const CACHE_FAIL_MS = 60 * 60 * 1000; // 실패: 1시간 후 다시 시도
const FETCH_TIMEOUT_MS = 6000;
const MAX_BYTES = 500 * 1024;
const MAX_REDIRECTS = 5;
const UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

function emptyResult(url) {
  return { url, title: '', description: '', image: '', siteName: '' };
}

function clip(s, n) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n) : s;
}

function isPrivateIPv4(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((x) => Number.isNaN(x))) return true;
  const [a, b] = p;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isPrivateIP(ip) {
  if (net.isIPv4(ip)) return isPrivateIPv4(ip);
  if (net.isIPv6(ip)) {
    const x = ip.toLowerCase();
    if (x === '::' || x === '::1') return true;
    const mapped = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIPv4(mapped[1]);
    if (x.startsWith('::ffff:')) return true;
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(x);
  }
  return true;
}

function isBlockedHostname(host) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan') || h.endsWith('.home')) return true;
  if (h === 'metadata' || h === 'metadata.google.internal') return true;
  if (net.isIP(h)) return isPrivateIP(h);
  if (!h.includes('.')) return true; // 단일 이름 호스트 차단
  if (/^[0-9.]+$/.test(h) || /^0x/i.test(h)) return true; // 이상한 숫자 표기
  return false;
}

async function assertSafeUrl(u) {
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad protocol');
  if (u.username || u.password) throw new Error('credentials in url');
  if (u.port && !['80', '443', '8080', '8443'].includes(u.port)) throw new Error('bad port');
  const host = u.hostname;
  if (isBlockedHostname(host)) throw new Error('blocked host');
  if (!net.isIP(host.replace(/^\[|\]$/g, ''))) {
    const addrs = await dns.lookup(host, { all: true });
    if (!addrs.length || addrs.some((a) => isPrivateIP(a.address))) throw new Error('private address');
  }
}

function parseUrl(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s.length > 2048) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (isBlockedHostname(u.hostname)) return null;
    u.hash = '';
    return u;
  } catch (_) {
    return null;
  }
}

function youtubeId(u) {
  const host = u.hostname.toLowerCase().replace(/^www\.|^m\.|^music\./, '');
  let id = '';
  if (host === 'youtu.be') {
    id = u.pathname.split('/')[1] || '';
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v') || '';
    else {
      const m = u.pathname.match(/^\/(shorts|embed|live|v)\/([^/?#]+)/);
      if (m) id = m[2];
    }
  }
  return /^[A-Za-z0-9_-]{6,20}$/.test(id) ? id : '';
}

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·',
  hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  copy: '©', reg: '®', trade: '™', laquo: '«', raquo: '»', bull: '•',
};

function decodeEntities(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return m;
      try {
        return String.fromCodePoint(code);
      } catch (_) {
        return m;
      }
    }
    const v = NAMED_ENTITIES[e.toLowerCase()];
    return v !== undefined ? v : m;
  });
}

function parseAttrs(tag) {
  const attrs = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let m;
  while ((m = re.exec(tag))) {
    const v = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4];
    attrs[m[1].toLowerCase()] = v;
  }
  return attrs;
}

function normalizeCharset(cs) {
  if (!cs) return '';
  const c = cs.toLowerCase().trim().replace(/["']/g, '');
  if (['euc-kr', 'euckr', 'ks_c_5601-1987', 'ksc5601', 'cp949', 'x-windows-949', 'windows-949', 'uhc'].includes(c)) {
    return 'euc-kr';
  }
  return c;
}

function sniffCharset(contentType, bytes) {
  const fromHeader = (contentType || '').match(/charset\s*=\s*([^;\s]+)/i);
  if (fromHeader) return normalizeCharset(fromHeader[1]);
  const head = Buffer.from(bytes.subarray(0, Math.min(bytes.length, 4096))).toString('latin1');
  const m1 = head.match(/<meta[^>]+charset\s*=\s*["']?\s*([a-zA-Z0-9_\-:.]+)/i);
  if (m1) return normalizeCharset(m1[1]);
  return 'utf-8';
}

function decodeBody(bytes, charset) {
  const tryDecode = (cs) => new TextDecoder(cs, { fatal: false }).decode(bytes);
  try {
    return tryDecode(charset || 'utf-8');
  } catch (_) {
    return tryDecode('utf-8');
  }
}

function parseHtml(html, finalUrl) {
  const head = html.length > 400000 ? html.slice(0, 400000) : html;
  const meta = {};
  const metaRe = /<meta\b[^>]*>/gi;
  let m;
  while ((m = metaRe.exec(head))) {
    const a = parseAttrs(m[0]);
    const key = (a.property || a.name || a.itemprop || '').toLowerCase().trim();
    if (!key || a.content === undefined) continue;
    if (meta[key] === undefined) meta[key] = a.content;
  }
  const titleTag = (head.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';

  const pick = (...keys) => {
    for (const k of keys) {
      const v = meta[k];
      if (v && v.trim()) return decodeEntities(v);
    }
    return '';
  };

  const title = pick('og:title', 'twitter:title') || decodeEntities(titleTag);
  const description = pick('og:description', 'twitter:description', 'description');
  let image = pick('og:image', 'og:image:url', 'og:image:secure_url', 'twitter:image', 'twitter:image:src', 'image');
  if (image) {
    try {
      const iu = new URL(image.trim(), finalUrl);
      image = iu.protocol === 'http:' || iu.protocol === 'https:' ? iu.href : '';
    } catch (_) {
      image = '';
    }
  }
  let siteName = pick('og:site_name', 'application-name');
  if (!siteName) {
    try {
      siteName = new URL(finalUrl).hostname.replace(/^www\./, '');
    } catch (_) {
      siteName = '';
    }
  }
  return { title, description, image, siteName };
}

async function readLimited(res, limit) {
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const out = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  return out.length > limit ? out.subarray(0, limit) : out;
}

async function fetchPage(startUrl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    let current = new URL(startUrl);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      await assertSafeUrl(current);
      const res = await fetch(current.href, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': UA,
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.5',
        },
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        current = new URL(res.headers.get('location'), current);
        res.body && res.body.cancel().catch(() => {});
        continue;
      }
      if (!res.ok) {
        res.body && res.body.cancel().catch(() => {});
        return null;
      }
      const ct = res.headers.get('content-type') || '';
      if (ct && !/html|xml/i.test(ct)) {
        res.body && res.body.cancel().catch(() => {});
        // 이미지 링크 자체라면 이미지로 미리보기
        if (/^image\//i.test(ct)) {
          return { finalUrl: current.href, parsed: { title: '', description: '', image: current.href, siteName: current.hostname.replace(/^www\./, '') } };
        }
        return null;
      }
      const bytes = await readLimited(res, MAX_BYTES);
      const html = decodeBody(bytes, sniffCharset(ct, bytes));
      return { finalUrl: current.href, parsed: parseHtml(html, current.href) };
    }
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function youtubePreview(url, id) {
  const result = {
    url,
    title: '',
    description: '',
    image: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    siteName: 'YouTube',
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const watchUrl = `https://www.youtube.com/watch?v=${id}`;
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
      { signal: controller.signal, headers: { 'User-Agent': UA, 'Accept-Language': 'ko-KR,ko' } }
    );
    if (res.ok) {
      const j = await res.json();
      result.title = j.title || '';
      result.description = j.author_name || '';
    }
  } catch (e) {
    logger.warn('youtube oembed failed', e.message);
  } finally {
    clearTimeout(timer);
  }
  return result;
}

exports.linkPreview = onCall(
  { region: REGION, timeoutSeconds: 20, memory: '256MiB', maxInstances: 5 },
  async (request) => {
    if (!request.auth) throw new HttpsError('unauthenticated', '로그인이 필요합니다.');
    const me = await db.collection('users').doc(request.auth.uid).get();
    if (!me.exists || (me.data() || {}).status !== 'approved') {
      throw new HttpsError('permission-denied', '승인된 회원만 사용할 수 있습니다.');
    }

    const raw = request.data && request.data.url;
    const u = parseUrl(raw);
    if (!u) throw new HttpsError('invalid-argument', '올바른 http/https 주소가 아닙니다.');
    const url = u.href;

    const key = crypto.createHash('sha1').update(url).digest('hex');
    const ref = db.collection('linkPreviews').doc(key);

    try {
      const cached = await ref.get();
      if (cached.exists) {
        const c = cached.data() || {};
        const age = Date.now() - (c.fetchedAt || 0);
        if (age < (c.ok ? CACHE_OK_MS : CACHE_FAIL_MS)) {
          return {
            url,
            title: c.title || '',
            description: c.description || '',
            image: c.image || '',
            siteName: c.siteName || '',
          };
        }
      }
    } catch (e) {
      logger.warn('cache read failed', e.message);
    }

    let result = emptyResult(url);
    try {
      const yt = youtubeId(u);
      if (yt) {
        result = await youtubePreview(url, yt);
      } else {
        const page = await fetchPage(url);
        if (page) result = { url, ...page.parsed };
      }
    } catch (e) {
      logger.info('linkPreview fetch failed', url, e && e.message);
      result = emptyResult(url);
    }

    result = {
      url,
      title: clip(result.title, 300),
      description: clip(result.description, 500),
      image: clip(result.image, 2000),
      siteName: clip(result.siteName, 100),
    };
    const ok = !!(result.title || result.image || result.description);

    try {
      await ref.set({ ...result, ok, fetchedAt: Date.now() });
    } catch (e) {
      logger.warn('cache write failed', e.message);
    }
    return result;
  }
);

