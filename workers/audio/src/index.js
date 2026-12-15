// 듣기 음원 잠금 프로그램
// 1) GET /sign?set={audioDir}  (Authorization: Bearer <Firebase 로그인 토큰>)
//    → 앱에 로그인한 학생·선생님인지 확인하고, 그 회차 음원을 LINK_MINUTES 동안 여는 서명을 돌려준다.
// 2) GET /a/{audioDir}/{NN}.mp3?e={만료}&s={서명}
//    → 서명·만료·요청 사이트를 확인하고 비공개 R2에서 음원을 보낸다(구간 요청 지원).
// 서명 키(SIGN_KEY)는 Cloudflare 비밀값. 코드·저장소에는 없음.

const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const DIR_RE = /^[0-9]{4}-(suneung|06|09)$/;
const FILE_RE = /^([0-9]{2})\.mp3$/;
let jwksCache = { keys: null, until: 0 };

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    try {
      if (url.pathname === '/sign') {
        if (req.method === 'OPTIONS') return cors(new Response(null, { status: 204 }), origin, allowed);
        if (req.method !== 'GET') return cors(text('method', 405), origin, allowed);
        if (!allowed.includes(origin)) return text('origin', 403);
        return cors(await sign(req, url, env), origin, allowed);
      }
      if (url.pathname.startsWith('/a/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') return text('method', 405);
        return await serve(req, url, env, allowed);
      }
      return text('not found', 404);
    } catch (e) {
      return cors(text('error', 500), origin, allowed);
    }
  }
};

function text(t, status) { return new Response(t, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } }); }
function cors(res, origin, allowed) {
  if (!allowed.includes(origin)) return res;
  const h = new Headers(res.headers);
  h.set('Access-Control-Allow-Origin', origin);
  h.set('Access-Control-Allow-Headers', 'Authorization');
  h.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
  h.set('Access-Control-Max-Age', '600');
  h.set('Vary', 'Origin');
  return new Response(res.body, { status: res.status, headers: h });
}

async function sign(req, url, env) {
  const dir = url.searchParams.get('set') || '';
  if (!DIR_RE.test(dir)) return text('set', 400);
  const auth = req.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const claims = token && await verifyIdToken(token, env.FIREBASE_PROJECT);
  if (!claims) return text('login', 401);
  if (!(await isAppUser(claims.sub, token, env.FIREBASE_DB))) return text('user', 403);
  const e = Math.floor(Date.now() / 1000) + 60 * (parseInt(env.LINK_MINUTES, 10) || 15);
  const s = await hmac(env.SIGN_KEY, dir + '|' + e);
  return new Response(JSON.stringify({ base: url.origin + '/a/' + dir + '/', query: 'e=' + e + '&s=' + s, expires: e }), {
    headers: { 'content-type': 'application/json', 'Cache-Control': 'no-store' }
  });
}

async function serve(req, url, env, allowed) {
  const parts = url.pathname.split('/'); // ['', 'a', dir, file]
  if (parts.length !== 4 || !DIR_RE.test(parts[2]) || !FILE_RE.test(parts[3])) return text('not found', 404);
  // 다른 사이트에 붙여 쓰기 막기: Referer가 있으면 우리 앱 주소여야 함 (일부 기기는 Referer를 안 보내서 없는 건 허용)
  const ref = req.headers.get('Referer');
  if (ref && !allowed.some(o => ref.startsWith(o + '/'))) return text('referer', 403);
  const e = parseInt(url.searchParams.get('e') || '0', 10);
  const s = url.searchParams.get('s') || '';
  if (!e || e < Math.floor(Date.now() / 1000)) return text('expired', 403);
  const want = await hmac(env.SIGN_KEY, parts[2] + '|' + e);
  if (!safeEqual(want, s)) return text('sign', 403);

  const key = parts[2] + '/' + parts[3];
  const range = parseRange(req.headers.get('Range'));
  const obj = req.method === 'HEAD' ? await env.AUDIO.head(key) : await env.AUDIO.get(key, range ? { range } : undefined);
  if (!obj) return text('not found', 404);
  const h = new Headers();
  h.set('Content-Type', 'audio/mpeg');
  h.set('Accept-Ranges', 'bytes');
  h.set('Cache-Control', 'private, max-age=600');
  h.set('etag', obj.httpEtag);
  if (req.method === 'HEAD') { h.set('Content-Length', String(obj.size)); return new Response(null, { headers: h }); }
  if (range && obj.range) {
    const start = obj.range.offset || 0;
    const len = obj.range.length != null ? obj.range.length : obj.size - start;
    h.set('Content-Range', 'bytes ' + start + '-' + (start + len - 1) + '/' + obj.size);
    h.set('Content-Length', String(len));
    return new Response(obj.body, { status: 206, headers: h });
  }
  h.set('Content-Length', String(obj.size));
  return new Response(obj.body, { headers: h });
}

function parseRange(v) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(v || '');
  if (!m) return null;
  if (m[1] === '' && m[2] !== '') return { suffix: parseInt(m[2], 10) };
  if (m[1] === '') return null;
  const offset = parseInt(m[1], 10);
  if (m[2] === '') return { offset };
  return { offset, length: parseInt(m[2], 10) - offset + 1 };
}

async function hmac(secret, msg) {
  if (!secret) throw new Error('SIGN_KEY missing');
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg));
  return b64url(new Uint8Array(sig));
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
function b64url(bytes) {
  let s = ''; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  const bin = atob(str); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Firebase 로그인 토큰 확인 (Google 공개키로 RS256 서명 검증 + 프로젝트·만료 확인)
async function verifyIdToken(token, project) {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let header, claims;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
  } catch (e) { return null; }
  if (header.alg !== 'RS256' || !header.kid) return null;
  const now = Math.floor(Date.now() / 1000);
  if (claims.aud !== project || claims.iss !== 'https://securetoken.google.com/' + project) return null;
  if (!claims.sub || claims.exp <= now || claims.iat > now + 300) return null;
  const jwk = (await getJwks()).find(k => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlDecode(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  return ok ? claims : null;
}
async function getJwks() {
  if (jwksCache.keys && Date.now() < jwksCache.until) return jwksCache.keys;
  const res = await fetch(JWKS_URL);
  const data = await res.json();
  const m = /max-age=(\d+)/.exec(res.headers.get('Cache-Control') || '');
  jwksCache = { keys: data.keys || [], until: Date.now() + 1000 * (m ? parseInt(m[1], 10) : 3600) };
  return jwksCache.keys;
}

// 아무나 만든 계정이 아니라, 앱에 등록된 학생(uids) 또는 선생님(admins)인지 DB에서 확인
async function isAppUser(uid, token, dbUrl) {
  const q = '.json?auth=' + encodeURIComponent(token);
  const u = await fetch(dbUrl + '/uids/' + encodeURIComponent(uid) + q);
  if (u.ok && (await u.json()) != null) return true;
  const a = await fetch(dbUrl + '/admins/' + encodeURIComponent(uid) + q);
  return a.ok && (await a.json()) === true;
}
