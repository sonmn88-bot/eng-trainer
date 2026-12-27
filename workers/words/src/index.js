// 단어 잠금 서버: 학생마다 통과한 주차까지만 단어를 주고, 해금 시험을 서버에서 내고 채점한다.
// 로그인: Authorization: Bearer <Firebase 로그인 토큰>. 학생은 uids/{uid}.id, 선생님은 admins/{uid}로 확인.
//   GET  /words?set=core          열린 주차 단어 [[영어, 뜻, 'Day N']]. 로그인 없으면 GUEST_WEEKS주까지만(0이면 401). 선생님은 전부
//   GET  /words?set=wm-basic      다른 단어장도 같은 방식(GATED). 주차 = 단어장 원래 Day. 학생·단어장마다 진도 따로
//                                  GATED에 없는 세트는 set_rows에서 로그인한 사람에게 전부
//   GET  /data?name=examples      예문·연상법·혼동 단어쌍 (로그인 필요)
//   POST /lookup {words}         내 단어 사진 등록용 뜻 찾기 (한 번에 80개까지). 뜻만 주고 어느 단어장·주차인지는 알려 주지 않음
//   POST /example {word, ko}     내 단어 예문 만들기 (example.js, 하루 횟수 제한, 만든 것은 저장해 다시 씀)
//   POST /feedback {items}       퀴즈 오답 분석 (feedback.js, 하루 횟수 제한, 저장 안 함)
//   GET  /progress                (학생) 단어장별 열린 주차·단계 — 기록 있는 단어장만, 새 기록은 안 만듦 (홈 '내 단어장')
//   GET  /state?set=core          지금 주차·단계·다시 볼 수 있는 시각·이번 주차 최근 점수(fullLast·cumLast)
//   POST /start {set, kind}        시험지(정답 없이). kind = full(이번 주 전체) | wrong(틀린 것만) | cum(누적 복습)
//   POST /submit {id, answers}     서버 채점 → 결과·다음 단계. wrong = [영어, 뜻, 고른 뜻, [그 뜻의 단어들]] (안 고르면 null, 시간 넘긴 제출은 앞 두 칸만)
//   GET  /admin/gates?set=core     (선생님) 학생별 진행·최근 시험
//   POST /admin/gate {sid, set, unlocked?, maxWrong?, cumPass?, clearFails?}  (선생님) 직접 열기·잠그기·기준 바꾸기
// 단어는 D1(words 표)에만 있다. 공개 저장소·사이트에는 두지 않는다.

import { example } from './example.js';
import { feedback } from './feedback.js';

const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
export const RULES = {
  secPerQ: 9, graceSec: 90,
  full: { maxWrong: 5, coolMin: 180, perDay: 2 },
  wrong: { coolMin: 0, perDay: 50 },
  cum: { n: 50, pass: 45, coolMin: 60, perDay: 3 },
  alertFails: 3,
};
const SET_RE = /^[a-z0-9_-]{1,20}$/;
// 주차 해금 시험이 걸린 단어장 (학생·단어장마다 진도 따로). 여기 없는 세트는 로그인만 하면 전부
export const GATED = new Set(['core', 'wm-basic', 'wm-hyper', 'wm-suneung', 'wm-edu', 'ebs-intro', 'ebs-basic', 'ebs-adv']);
// 이번 주 전체 시험 허용 오답: 학생별 기준이 없으면 문항 수에 비례 (150문항 = 5개, 최소 2개)
export function fullMaxWrong(g, n) {
  if (g.max_wrong != null) return g.max_wrong;
  return Math.max(2, Math.round((n || 150) * RULES.full.maxWrong / 150));
}
async function weekCount(env, set, week) {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM words WHERE set_id = ? AND week = ?').bind(set, week).first();
  return (r && r.n) || 0;
}
let jwksCache = { keys: null, until: 0 };

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    const out = (res) => cors(res, origin, allowed);
    try {
      if (req.method === 'OPTIONS') return out(new Response(null, { status: 204 }));
      if (origin && !allowed.includes(origin)) return json({ error: 'origin' }, 403);
      const p = url.pathname;
      const route = (m, path) => req.method === m && p === path;
      const set = url.searchParams.get('set') || 'core';
      if (route('GET', '/words')) return out(await getWords(req, env, set));
      const who = await whoIs(req, env);
      if (!who) return out(json({ error: 'login' }, 401));
      if (route('GET', '/data')) return out(await getData(env, url.searchParams.get('name')));
      if (route('POST', '/lookup')) return out(await lookup(env, await body(req)));
      if (route('POST', '/example')) { const [st, o] = await example(env, who, await body(req)); return out(json(o, st)); }
      if (route('POST', '/feedback')) { const [st, o] = await feedback(env, who, await body(req)); return out(json(o, st)); }
      if (route('GET', '/state')) return out(await getState(env, who, set));
      if (route('GET', '/progress')) return out(await getProgress(env, who));
      if (route('POST', '/start')) return out(await start(env, who, await body(req)));
      if (route('POST', '/submit')) return out(await submit(env, who, await body(req)));
      if (p.startsWith('/admin/')) {
        if (!who.admin) return out(json({ error: 'admin' }, 403));
        if (route('GET', '/admin/gates')) return out(await adminGates(env, set));
        if (route('POST', '/admin/gate')) return out(await adminGate(env, await body(req)));
      }
      return out(json({ error: 'not found' }, 404));
    } catch (e) {
      return out(json({ error: e.status ? e.message : 'error' }, e.status || 500));
    }
  },
};

// ── 공통 ──
function json(o, status) { return new Response(JSON.stringify(o), { status: status || 200, headers: { 'content-type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } }); }
function bad(msg, status) { const e = new Error(msg); e.status = status || 400; return e; }
async function body(req) { try { return await req.json(); } catch (e) { throw bad('body'); } }
function cors(res, origin, allowed) {
  if (!allowed.includes(origin)) return res;
  const h = new Headers(res.headers);
  h.set('Access-Control-Allow-Origin', origin);
  h.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  h.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  h.set('Access-Control-Max-Age', '600');
  h.set('Vary', 'Origin');
  return new Response(res.body, { status: res.status, headers: h });
}
const nowSec = () => Math.floor(Date.now() / 1000);
// 한국 시간 기준 오늘 0시 (하루 횟수 제한용)
function kstDayStart(t) { const k = t + 9 * 3600; return k - (k % 86400) - 9 * 3600; }
function rand(n) { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; }
function shuffle(arr) { for (let i = arr.length - 1; i > 0; i--) { const j = rand(i + 1); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; }
function checkSet(set) { if (!SET_RE.test(set || '')) throw bad('set'); return set; }

// ── 로그인 확인 ──
async function whoIs(req, env) {
  const auth = req.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const claims = token && await verifyIdToken(token, env.FIREBASE_PROJECT);
  if (!claims) return null;
  const q = '.json?auth=' + encodeURIComponent(token);
  const [a, u] = await Promise.all([
    fetch(env.FIREBASE_DB + '/admins/' + encodeURIComponent(claims.sub) + q).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch(env.FIREBASE_DB + '/uids/' + encodeURIComponent(claims.sub) + q).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  const admin = a === true;
  const sid = u && typeof u.id === 'string' ? u.id : null;
  if (!admin && !sid) return null;
  return { uid: claims.sub, admin, sid };
}

// ── 단어 ──
async function maxWeek(env, set) {
  const r = await env.DB.prepare('SELECT MAX(week) AS w FROM words WHERE set_id = ?').bind(set).first();
  return (r && r.w) || 0;
}
async function wordsUpTo(env, set, week) {
  const { results } = await env.DB.prepare('SELECT week, en, ko FROM words WHERE set_id = ? AND week <= ? ORDER BY week, idx').bind(set, week).all();
  return results || [];
}
async function getWords(req, env, set) {
  checkSet(set);
  if (!GATED.has(set)) return getOpenSet(req, env, set);
  const auth = req.headers.get('Authorization') || '';
  // 로그인 안 한 사람에게 보여 줄 주차 수. 0(기본)이면 단어를 하나도 주지 않고 401
  const guest = Math.max(0, parseInt(env.GUEST_WEEKS ?? '0', 10) || 0);
  let upTo = guest;
  let who = null;
  if (auth) { who = await whoIs(req, env); if (!who) return json({ error: 'login' }, 401); }
  if (!who && !guest) return json({ error: 'login' }, 401);
  if (who && who.admin && !who.sid) upTo = await maxWeek(env, set);
  else if (who && who.admin && new URL(req.url).searchParams.get('all') === '1') upTo = await maxWeek(env, set);
  else if (who) upTo = (await gateRow(env, who.sid, set)).unlocked;
  const rows = await wordsUpTo(env, set, upTo);
  return json({ set, upTo, weeks: await maxWeek(env, set), words: rows.map((w) => [w.en, w.ko, 'Day ' + w.week]) });
}

// 잠금 없는 단어장: 로그인한 사람에게 원래 파일 그대로의 줄 전부
async function getOpenSet(req, env, set) {
  const who = await whoIs(req, env);
  if (!who) return json({ error: 'login' }, 401);
  const { results } = await env.DB.prepare('SELECT row FROM set_rows WHERE set_id = ? ORDER BY idx').bind(set).all();
  if (!results || !results.length) return json({ error: 'no set' }, 404);
  return json({ set, words: results.map((r) => JSON.parse(r.row)) });
}
// 덩어리 자료 (예문 등): 조각을 이어 붙여 그대로 돌려줌
async function getData(env, name) {
  if (!SET_RE.test(name || '')) throw bad('name');
  const { results } = await env.DB.prepare('SELECT body FROM blob WHERE name = ? ORDER BY part').bind(name).all();
  if (!results || !results.length) return json({ error: 'no data' }, 404);
  return new Response(results.map((r) => r.body).join(''), { headers: { 'content-type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

// 뜻 찾기: 학생이 이미 손에 든(찍은) 단어의 뜻만 준다. 잠긴 주차 단어라도 뜻은 사전에 있는 내용이고,
// 단어장 이름·주차·단어 목록은 새지 않는다. 여러 단어장에 있으면 앞 순서의 뜻을 쓴다
const LOOKUP_ORDER = ['core', 'wm-suneung', 'wm-hyper', 'wm-edu', 'ebs-adv', 'ebs-basic', 'wm-basic', 'ebs-intro'];
async function lookup(env, b) {
  const list = [...new Set((Array.isArray(b.words) ? b.words : []).map((w) => String(w).trim().toLowerCase()).filter((w) => /^[a-z][a-z' -]{0,39}$/.test(w)))].slice(0, 80);
  const best = {};
  if (list.length) {
    const { results } = await env.DB.prepare('SELECT set_id, en, ko FROM words WHERE en COLLATE NOCASE IN (' + list.map(() => '?').join(',') + ')').bind(...list).all();
    for (const r of results || []) {
      const en = r.en.toLowerCase(), rank = LOOKUP_ORDER.indexOf(r.set_id) + 1 || 99;
      if (!best[en] || rank < best[en].rank) best[en] = { rank, ko: r.ko };
    }
  }
  return json({ found: Object.fromEntries(Object.entries(best).map(([en, v]) => [en, v.ko])) });
}

// ── 진행 상태 ──
async function gateRow(env, sid, set) {
  const g = await env.DB.prepare('SELECT * FROM gate WHERE sid = ? AND set_id = ?').bind(sid, set).first();
  if (g) return g;
  await env.DB.prepare('INSERT OR IGNORE INTO gate (sid, set_id, unlocked, updated) VALUES (?, ?, 1, ?)').bind(sid, set, nowSec()).run();
  return { sid, set_id: set, unlocked: 1, full_ok: 0, cum_ok: 0, pending: null, max_wrong: null, cum_pass: null, fails: 0 };
}
function pendingOf(g) { try { return JSON.parse(g.pending || '[]') || []; } catch (e) { return []; } }
function stageOf(g, top) {
  if (!g.full_ok) return pendingOf(g).length ? 'wrong' : 'full';
  if (g.unlocked >= 2 && !g.cum_ok) return 'cum';
  return g.unlocked >= top ? 'complete' : 'full';
}
async function lastTries(env, sid, set, kind, week) {
  const { results } = await env.DB.prepare('SELECT created, done FROM session WHERE sid = ? AND set_id = ? AND kind = ? AND week = ? AND created >= ? ORDER BY created DESC')
    .bind(sid, set, kind, week, nowSec() - 86400 * 2).all();
  return results || [];
}
async function lastFailAt(env, sid, set, kind, week) {
  const r = await env.DB.prepare('SELECT at, passed FROM attempt WHERE sid = ? AND set_id = ? AND kind = ? AND week = ? ORDER BY at DESC LIMIT 1').bind(sid, set, kind, week).first();
  return r && !r.passed ? r.at : 0;
}
// 지금 이 시험을 볼 수 있는지: 쉬는 시간(실패 뒤)·하루 횟수 (같은 주차 기준)
async function availability(env, sid, set, kind, week) {
  const rule = RULES[kind];
  const t = nowSec();
  const tries = await lastTries(env, sid, set, kind, week);
  const today = tries.filter((s) => s.created >= kstDayStart(t)).length;
  const fail = await lastFailAt(env, sid, set, kind, week);
  let next = fail ? fail + rule.coolMin * 60 : 0;
  if (today >= rule.perDay) next = Math.max(next, kstDayStart(t) + 86400);
  return { today, perDay: rule.perDay, nextAt: next > t ? next : 0 };
}
async function getState(env, who, set) {
  checkSet(set);
  if (!who.sid) return json({ set, admin: true });
  const g = await gateRow(env, who.sid, set);
  const top = await maxWeek(env, set);
  const stage = stageOf(g, top);
  const kind = stage === 'complete' ? null : stage;
  const fullN = await weekCount(env, set, g.unlocked);
  return json({
    set, week: g.unlocked, weeks: top, stage, pending: pendingOf(g).length, fullN,
    maxWrong: fullMaxWrong(g, fullN), cumPass: g.cum_pass ?? RULES.cum.pass, cumN: RULES.cum.n, secPerQ: RULES.secPerQ,
    fails: g.fails, wait: kind ? await availability(env, who.sid, set, kind, g.unlocked) : null,
    fullLast: await lastScore(env, who.sid, set, 'full', g.unlocked), cumLast: await lastScore(env, who.sid, set, 'cum', g.unlocked),
  });
}
// 이번 주차에서 가장 최근 본 시험 점수 (잠긴 주차 팝업의 진행 상황용)
// 학생 홈 '내 단어장': 시작한 단어장(gate 기록 있음)만. 기록을 새로 만들지 않아 선생님 표의 '안 열어 봄'이 그대로 남음
async function getProgress(env, who) {
  if (!who.sid) return json({ sets: [] });
  const { results: tops } = await env.DB.prepare('SELECT set_id, MAX(week) AS w FROM words GROUP BY set_id').all();
  const top = {}; (tops || []).forEach((r) => { top[r.set_id] = r.w || 1; });
  const { results: gates } = await env.DB.prepare('SELECT * FROM gate WHERE sid = ?').bind(who.sid).all();
  return json({ sets: (gates || []).filter((g) => GATED.has(g.set_id)).map((g) => {
    const t = top[g.set_id] || 1;
    return { set: g.set_id, week: g.unlocked, weeks: t, stage: stageOf(g, t), pending: pendingOf(g).length };
  }) });
}
async function lastScore(env, sid, set, kind, week) {
  const r = await env.DB.prepare('SELECT correct, total, passed FROM attempt WHERE sid = ? AND set_id = ? AND kind = ? AND week = ? ORDER BY at DESC, id DESC LIMIT 1').bind(sid, set, kind, week).first();
  return r ? { correct: r.correct, total: r.total, passed: !!r.passed } : null;
}

// ── 시험 내기 ──
function makeItems(targets, pool) {
  const kos = [...new Set(pool.map((w) => w.ko))];
  return shuffle(targets.slice()).map((w) => {
    const opts = [w.ko];
    let guard = 0;
    while (opts.length < 4 && guard++ < 200) { const k = kos[rand(kos.length)]; if (!opts.includes(k)) opts.push(k); }
    shuffle(opts);
    return { en: w.en, ko: w.ko, week: w.week, opts, a: opts.indexOf(w.ko) };
  });
}
async function pickCum(env, sid, set, week, pool) {
  const n = RULES.cum.n;
  const prev = pool.filter((w) => w.week === week - 1);
  const older = pool.filter((w) => w.week < week - 1);
  const { results } = await env.DB.prepare('SELECT en FROM miss WHERE sid = ? AND set_id = ? ORDER BY n DESC, last DESC').bind(sid, set).all();
  const missed = new Set((results || []).map((r) => r.en));
  const take = (list, k) => {
    const m = shuffle(list.filter((w) => missed.has(w.en))), rest = shuffle(list.filter((w) => !missed.has(w.en)));
    return m.concat(rest).slice(0, k);
  };
  if (!older.length) return take(prev, n);
  const half = Math.min(Math.ceil(n / 2), prev.length);
  return take(prev, half).concat(take(older, n - half));
}
async function start(env, who, b) {
  if (!who.sid) throw bad('student only', 403);
  const set = checkSet(b.set || 'core');
  const kind = b.kind;
  if (!['full', 'wrong', 'cum'].includes(kind)) throw bad('kind');
  const g = await gateRow(env, who.sid, set);
  const top = await maxWeek(env, set);
  if (!top) throw bad('no words', 409);
  const stage = stageOf(g, top);
  if (stage !== kind) throw bad('stage:' + stage, 409);
  const av = await availability(env, who.sid, set, kind, g.unlocked);
  if (av.nextAt) return json({ error: 'wait', wait: av }, 429);
  const week = g.unlocked;
  const pool = await wordsUpTo(env, set, week);
  let targets;
  if (kind === 'full') targets = pool.filter((w) => w.week === week);
  else if (kind === 'wrong') { const p = new Set(pendingOf(g)); targets = pool.filter((w) => w.week === week && p.has(w.en)); }
  else targets = await pickCum(env, who.sid, set, week, pool.filter((w) => w.week < week));
  if (!targets.length) throw bad('empty', 409);
  const items = makeItems(targets, pool);
  const id = crypto.randomUUID();
  const t = nowSec();
  const expires = t + items.length * RULES.secPerQ + RULES.graceSec;
  await env.DB.prepare('INSERT INTO session (id, sid, set_id, week, kind, items, created, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, who.sid, set, week, kind, JSON.stringify(items), t, expires).run();
  return json({ id, kind, week, secPerQ: RULES.secPerQ, expires, items: items.map((it, i) => ({ i, en: it.en, opts: it.opts })) });
}

// ── 채점 ──
async function submit(env, who, b) {
  if (!who.sid) throw bad('student only', 403);
  const s = await env.DB.prepare('SELECT * FROM session WHERE id = ?').bind(String(b.id || '')).first();
  if (!s || s.sid !== who.sid) throw bad('session', 404);
  if (s.done) throw bad('done', 409);
  // 같은 시험지 두 번 제출 막기 (먼저 done=1로 바꾼 요청만 통과)
  const lock = await env.DB.prepare('UPDATE session SET done = 1 WHERE id = ? AND done = 0').bind(s.id).run();
  if (!lock.meta || lock.meta.changes !== 1) throw bad('done', 409);
  const items = JSON.parse(s.items);
  const ans = Array.isArray(b.answers) ? b.answers : [];
  const late = nowSec() > s.expires;
  const wrong = [];
  const picks = new Map(); // 틀린 문항 → 고른 뜻
  items.forEach((it, i) => { if (late || ans[i] !== it.a) { wrong.push(it); picks.set(it, Number.isInteger(ans[i]) && it.opts[ans[i]] || null); } });
  const correct = items.length - wrong.length;
  const g = await gateRow(env, s.sid, s.set_id);
  const top = await maxWeek(env, s.set_id);
  // 시험지를 받은 뒤 선생님이 단계를 바꿨으면 기록만 남기고 진행은 그대로
  const stale = g.unlocked !== s.week || stageOf(g, top) !== s.kind;
  let passed = false;
  const upd = {};
  if (s.kind === 'full') {
    passed = wrong.length <= fullMaxWrong(g, items.length);
    if (passed) { upd.pending = wrong.length ? JSON.stringify(wrong.map((w) => w.en)) : null; upd.full_ok = wrong.length ? 0 : 1; }
  } else if (s.kind === 'wrong') {
    passed = wrong.length === 0;
    upd.pending = wrong.length ? JSON.stringify(wrong.map((w) => w.en)) : null;
    if (passed) upd.full_ok = 1;
  } else {
    const need = Math.min(g.cum_pass ?? RULES.cum.pass, items.length);
    passed = correct >= need;
    if (passed) upd.cum_ok = 1;
  }
  const stmts = [];
  const t = nowSec();
  stmts.push(env.DB.prepare('INSERT INTO attempt (sid, set_id, week, kind, total, correct, passed, wrong, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(s.sid, s.set_id, s.week, s.kind, items.length, correct, passed ? 1 : 0, JSON.stringify(wrong.map((w) => w.en)), t));
  for (const w of late ? [] : wrong) { // 시간 넘긴 제출은 진짜로 틀린 게 아니라서 '틀린 단어'로 남기지 않음
    stmts.push(env.DB.prepare('INSERT INTO miss (sid, set_id, en, n, last) VALUES (?, ?, ?, 1, ?) ON CONFLICT (sid, set_id, en) DO UPDATE SET n = n + 1, last = excluded.last')
      .bind(s.sid, s.set_id, w.en, t));
  }
  let unlockedNow = false;
  if (!stale) {
    const next = Object.assign({}, g, upd);
    // 실패는 '틀린 것만 다시'를 빼고 연속 실패로 셈 (선생님 알림용)
    if (s.kind !== 'wrong') next.fails = passed ? 0 : (g.fails || 0) + 1;
    if (next.full_ok && (next.unlocked < 2 || next.cum_ok) && next.unlocked < top) {
      next.unlocked += 1; next.full_ok = 0; next.cum_ok = 0; next.pending = null; unlockedNow = true;
    }
    stmts.push(env.DB.prepare('UPDATE gate SET unlocked = ?, full_ok = ?, cum_ok = ?, pending = ?, fails = ?, updated = ? WHERE sid = ? AND set_id = ?')
      .bind(next.unlocked, next.full_ok, next.cum_ok, next.pending ?? null, next.fails || 0, t, s.sid, s.set_id));
  }
  await env.DB.batch(stmts);
  const after = await gateRow(env, s.sid, s.set_id);
  return json({
    kind: s.kind, week: s.week, total: items.length, correct, passed, late, stale, unlocked: unlockedNow, nowWeek: after.unlocked,
    stage: stageOf(after, top), pending: pendingOf(after).length,
    wrong: await withPicks(env, s, wrong, late ? null : picks),
  });
}

// 틀린 문항에 고른 뜻과 그 뜻을 가진 단어(열린 주차에서)를 붙임. 채점이 끝난 뒤에만 부르고, 여기서 실패해도 결과는 그대로 나감
async function withPicks(env, s, wrong, picks) {
  if (!picks) return wrong.map((w) => [w.en, w.ko]);
  const from = {};
  try {
    if ([...picks.values()].some(Boolean)) for (const w of await wordsUpTo(env, s.set_id, s.week)) (from[w.ko] = from[w.ko] || []).push(w.en);
  } catch (e) { console.error('picks', String(e).slice(0, 200)); }
  return wrong.map((w) => { const p = picks.get(w); return p ? [w.en, w.ko, p, from[p] || []] : [w.en, w.ko, null]; });
}

// ── 선생님 ──
async function adminGates(env, set) {
  checkSet(set);
  const top = await maxWeek(env, set);
  const { results: gates } = await env.DB.prepare('SELECT * FROM gate WHERE set_id = ?').bind(set).all();
  const { results: tries } = await env.DB.prepare('SELECT sid, week, kind, total, correct, passed, at FROM attempt WHERE set_id = ? ORDER BY at DESC LIMIT 200').bind(set).all();
  return json({
    set, weeks: top, rules: RULES,
    gates: (gates || []).map((g) => ({ sid: g.sid, week: g.unlocked, stage: stageOf(g, top), pending: pendingOf(g).length, fails: g.fails,
      alert: g.fails >= RULES.alertFails, maxWrong: g.max_wrong, cumPass: g.cum_pass, updated: g.updated })),
    attempts: tries || [],
  });
}
async function adminGate(env, b) {
  const set = checkSet(b.set || 'core');
  const sid = String(b.sid || '');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(sid)) throw bad('sid');
  const g = await gateRow(env, sid, set);
  const top = await maxWeek(env, set);
  const next = Object.assign({}, g);
  if (b.unlocked != null) {
    const w = parseInt(b.unlocked, 10);
    if (!(w >= 1 && w <= Math.max(1, top))) throw bad('unlocked');
    if (w !== g.unlocked) { next.unlocked = w; next.full_ok = 0; next.cum_ok = 0; next.pending = null; }
  }
  const num = (v, lo, hi) => { if (v === null || v === '') return null; const n = parseInt(v, 10); if (!(n >= lo && n <= hi)) throw bad('range'); return n; };
  if ('maxWrong' in b) next.max_wrong = num(b.maxWrong, 0, 150);
  if ('cumPass' in b) next.cum_pass = num(b.cumPass, 1, RULES.cum.n);
  if (b.clearFails) next.fails = 0;
  await env.DB.prepare('UPDATE gate SET unlocked = ?, full_ok = ?, cum_ok = ?, pending = ?, max_wrong = ?, cum_pass = ?, fails = ?, updated = ? WHERE sid = ? AND set_id = ?')
    .bind(next.unlocked, next.full_ok, next.cum_ok, next.pending ?? null, next.max_wrong ?? null, next.cum_pass ?? null, next.fails || 0, nowSec(), sid, set).run();
  return json({ ok: true, sid, week: next.unlocked, stage: stageOf(next, top) });
}

// ── Firebase 로그인 토큰 확인 (Google 공개키, RS256) ──
function b64urlDecode(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  const bin = atob(str); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function verifyIdToken(token, project) {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let header, claims;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
  } catch (e) { return null; }
  if (header.alg !== 'RS256' || !header.kid) return null;
  const now = nowSec();
  if (claims.aud !== project || claims.iss !== 'https://securetoken.google.com/' + project) return null;
  if (!claims.sub || claims.exp <= now || claims.iat > now + 300) return null;
  const jwk = (await getJwks()).find((k) => k.kid === header.kid);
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
