// 단어 잠금 서버 검사: 가짜 로그인 토큰 + node:sqlite로 만든 가짜 D1
// 주차 잠금·서버 채점·쉬는 시간·하루 횟수·틀린 것 다시·누적 복습·선생님 조정을 점검
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
const mod = await import(new URL('../workers/words/src/index.js', import.meta.url));
const W = mod.default;
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.log('  FAIL', m); } };

// 시계 조작
// 시작을 늘 한국 낮 12시로 맞춤 (밤 9시 뒤에 돌리면 자정까지 3시간이 안 남아 '쉬는 시간' 검사가 틀리던 것)
const sysNow = Date.now, toNoon = 12 * 3600e3 - ((sysNow() + 9 * 3600e3) % 86400e3);
let shift = 0; const realNow = () => sysNow() + toNoon; Date.now = () => realNow() + shift * 1000;
const kstMidnightAfter = () => { const t = Math.floor(Date.now() / 1000) + 9 * 3600; return 86400 - (t % 86400) + 60; };

// 가짜 D1
const sq = new DatabaseSync(':memory:');
sq.exec(fs.readFileSync(new URL('../workers/words/schema.sql', import.meta.url), 'utf8'));
const stmt = (sql) => ({ sql, args: [], bind(...a) { this.args = a; return this; },
  async first() { return sq.prepare(sql).get(...this.args) ?? null; },
  async all() { return { results: sq.prepare(sql).all(...this.args) }; },
  async run() { const r = sq.prepare(sql).run(...this.args); return { meta: { changes: Number(r.changes) } }; } });
const DB = { prepare: (sql) => stmt(sql), async batch(list) { sq.exec('BEGIN'); try { for (const s of list) await s.run(); sq.exec('COMMIT'); } catch (e) { sq.exec('ROLLBACK'); throw e; } } };
const KO = {};
for (let w = 1; w <= 3; w++) for (let i = 1; i <= 150; i++) {
  const en = `w${w}_${i}`; KO[en] = `뜻${w}_${i}`;
  sq.prepare('INSERT INTO words VALUES (?, ?, ?, ?, ?)').run('core', w, i, en, KO[en]);
}

// 가짜 로그인
const enc = (s) => new TextEncoder().encode(s);
const b64u = (b) => Buffer.from(b).toString('base64url');
const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = await crypto.subtle.exportKey('jwk', kp.publicKey); jwk.kid = 'k1'; jwk.alg = 'RS256';
async function tok(sub) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u(enc(JSON.stringify({ alg: 'RS256', kid: 'k1' })));
  const c = b64u(enc(JSON.stringify({ aud: 'eng-trainer-65cac', iss: 'https://securetoken.google.com/eng-trainer-65cac', sub, iat: now, exp: now + 3600 })));
  return h + '.' + c + '.' + b64u(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, enc(h + '.' + c))));
}
const UIDS = { U1: { id: 's1' }, U2: { id: 's2' }, U3: { id: 's3' } }, ADMINS = { T1: true };
globalThis.fetch = async (u) => {
  u = String(u);
  // 토큰(무작위 문자)에 'jwk'가 섞여도 헷갈리지 않게 키 주소를 정확히 비교
  if (u.startsWith('https://www.googleapis.com/service_accounts/v1/jwk/')) return new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'Cache-Control': 'max-age=100' } });
  const m = /\/(uids|admins)\/([^.?]+)\.json/.exec(u);
  if (m) return new Response(JSON.stringify((m[1] === 'uids' ? UIDS : ADMINS)[m[2]] ?? null));
  return new Response('?', { status: 404 });
};
const env = { FIREBASE_PROJECT: 'eng-trainer-65cac', FIREBASE_DB: 'https://db', ALLOWED_ORIGINS: 'https://sonmn88-bot.github.io', GUEST_WEEKS: '0', DB };
const ORI = 'https://sonmn88-bot.github.io';
async function call(method, path, who, body, origin = ORI) {
  const h = { Origin: origin }; if (who) h.Authorization = 'Bearer ' + await tok(who);
  if (body) h['Content-Type'] = 'application/json';
  const r = await W.fetch(new Request('https://w.test' + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined }), env);
  let j = null; try { j = await r.json(); } catch (e) {}
  return { status: r.status, j, h: r.headers };
}
// 시험 풀기: nWrong개만 일부러 틀림 (wrongPick으로 어떤 걸 틀릴지 고름)
async function take(who, kind, nWrong, wrongPick, set = 'core') {
  const s = await call('POST', '/start', who, { set, kind });
  if (s.status !== 200) return { start: s };
  const answers = s.j.items.map((it, i) => {
    const right = it.opts.indexOf(KO[it.en]);
    const miss = wrongPick ? wrongPick(it) : i < nWrong;
    return miss ? (right + 1) % 4 : right;
  });
  const r = await call('POST', '/submit', who, { id: s.j.id, answers });
  return { start: s, res: r };
}

// 1) 단어 보기
let r = await call('GET', '/words?set=core', null);
ok(r.status === 401 && !(r.j && r.j.words), '로그인 없으면 단어 없음(GUEST_WEEKS 0 → 401)');
for (const q of ['&week=2', '&all=1', '&upTo=12']) { const g = await call('GET', '/words?set=core' + q, null); ok(g.status === 401 && !(g.j && g.j.words), '로그인 없으면 ' + q + ' 줘도 401'); }
env.GUEST_WEEKS = '1';
const g1 = await call('GET', '/words?set=core', null);
ok(g1.status === 200 && g1.j.words.length === 150 && g1.j.words.every((w) => w[2] === 'Day 1'), 'GUEST_WEEKS 1이면 로그인 없이 1주차만');
env.GUEST_WEEKS = '0';
ok(r.h.get('Access-Control-Allow-Origin') === ORI, '앱 사이트에 CORS 허용');
r = await call('GET', '/words?set=core', null, null, 'https://evil.test');
ok(r.status === 403, '다른 사이트에서 요청 거부');
r = await call('GET', '/words?set=core', 'U1');
ok(r.j.words.length === 150 && r.j.upTo === 1, '학생 처음엔 1주차만');
r = await call('GET', '/words?set=core', 'NOBODY');
ok(r.status === 401, '앱에 등록 안 된 계정 거부');
r = await call('GET', '/words?set=core', 'T1');
ok(r.j.words.length === 450, '선생님은 전부');
r = await call('GET', '/state?set=core', 'U1');
ok(r.j.week === 1 && r.j.stage === 'full' && r.j.maxWrong === 5 && r.j.weeks === 3, '처음 상태: 1주차 전체 시험');
ok(r.j.fullLast === null && r.j.cumLast === null, '처음엔 최근 점수 없음');

// 2) 시험지에 정답 없음 + 단계 안 맞는 시험 거부
const s0 = await call('POST', '/start', 'U1', { set: 'core', kind: 'full' });
ok(s0.j.items.length === 150 && s0.j.items.every((it) => it.opts.length === 4 && !('a' in it) && !('ko' in it)), '150문항 4지선다, 정답 안 보냄');
ok(s0.j.items.every((it) => it.opts.every((o) => /^뜻1_/.test(o))), '보기는 열린 주차 뜻에서만');
ok(s0.j.secPerQ === 9 && Math.abs(s0.j.expires - (Date.now() / 1000 + shift) - (150 * 9 + 90)) < 5, '한 문제 9초 · 제출 기한 = 150×9+90초');
ok((await call('POST', '/start', 'U1', { set: 'core', kind: 'cum' })).status === 409, '지금 단계가 아닌 시험 거부');
ok((await call('POST', '/start', 'U1', { set: 'core', kind: 'xx' })).status === 400, '없는 시험 종류 거부');
ok((await call('POST', '/submit', 'U2', { id: s0.j.id, answers: [] })).status === 404, '다른 학생 시험지 제출 거부');
// 시간 넘겨 제출하면 0점
shift += 150 * 9 + 200;
r = await call('POST', '/submit', 'U1', { id: s0.j.id, answers: s0.j.items.map((it) => it.opts.indexOf(KO[it.en])) });
ok(r.j.late && r.j.correct === 0 && !r.j.passed, '제한 시간 넘기면 0점');
ok((await call('POST', '/submit', 'U1', { id: s0.j.id, answers: [] })).status === 409, '같은 시험지 두 번 제출 거부');

// 3) 실패 → 3시간 쉬기, 하루 2번
r = await call('GET', '/state?set=core', 'U1');
ok(r.j.wait && r.j.wait.nextAt > 0, '실패 뒤 쉬는 시간');
ok((await call('POST', '/start', 'U1', { set: 'core', kind: 'full' })).status === 429, '쉬는 시간엔 시험 못 봄');
shift += kstMidnightAfter();
let t = await take('U1', 'full', 6);
ok(t.res.j.correct === 144 && !t.res.j.passed, '6개 틀리면 불합격 (최대 5개)');
shift += 3 * 3600 + 10;
const sameDayLeft = (await call('GET', '/state?set=core', 'U1')).j.wait;
t = await take('U1', 'full', 3);
ok(t.res.j.passed && t.res.j.stage === 'wrong' && t.res.j.pending === 3 && t.res.j.wrong.length === 3, '3개 틀리면 통과, 틀린 3개 다시 풀기 단계');
ok(t.res.j.wrong.every((w) => KO[w[0]] === w[1]), '틀린 단어와 뜻을 돌려줌');
ok(sameDayLeft && sameDayLeft.today <= 2, '하루 횟수 기록');

// 4) 틀린 것만 다시: 100%까지
t = await take('U1', 'wrong', 1);
ok(t.start.j.items.length === 3 && !t.res.j.passed && t.res.j.pending === 1, '틀린 것만 3문항, 1개 또 틀리면 남은 1개');
t = await take('U1', 'wrong', 0);
ok(t.start.j.items.length === 1 && t.res.j.passed && t.res.j.unlocked && t.res.j.nowWeek === 2, '다 맞히면 2주차 열림 (1주차는 누적 없음)');
r = await call('GET', '/words?set=core', 'U1');
ok(r.j.words.length === 300 && r.j.upTo === 2, '이제 2주차까지 보임');

// 5) 2주차: 전체 통과 → 누적 복습 50문항(틀린 적 있는 단어 먼저)
t = await take('U1', 'full', 0);
ok(t.res.j.passed && t.res.j.stage === 'cum' && !t.res.j.unlocked, '2주차 전체 통과해도 누적 복습 전엔 안 열림');
const missed = sq.prepare("SELECT en FROM miss WHERE sid='s1'").all().map((x) => x.en);
t = await take('U1', 'cum', 6);
ok(t.start.j.items.length === 50 && t.start.j.items.every((it) => /^w1_/.test(it.en)), '누적 50문항, 지난 주차에서');
ok(missed.filter((en) => /^w1_/.test(en)).every((en) => t.start.j.items.some((it) => it.en === en)), '틀린 적 있는 단어가 먼저 나옴');
ok(t.res.j.correct === 44 && !t.res.j.passed, '44개는 불합격 (45개 필요)');
ok((await call('POST', '/start', 'U1', { set: 'core', kind: 'cum' })).status === 429, '누적 실패 뒤 1시간 쉬기');
r = (await call('GET', '/state?set=core', 'U1')).j;
ok(r.stage === 'cum' && r.cumLast && r.cumLast.correct === 44 && r.cumLast.total === 50 && !r.cumLast.passed, '상태에 이번 주차 누적 최근 점수 44/50');
ok(r.fullLast && r.fullLast.correct === 150 && r.fullLast.passed && !('words' in r), '상태에 이번 주차 전체 시험 점수, 단어는 없음');
shift += 3600 + 10;
t = await take('U1', 'cum', 5);
ok(t.res.j.passed && t.res.j.unlocked && t.res.j.nowWeek === 3, '45개 맞히면 3주차 열림');

// 6) 3주차 누적: 2주차 반 + 1주차 반
t = await take('U1', 'full', 0);
t = await take('U1', 'cum', 0);
const wk = t.start.j.items.map((it) => it.en.slice(0, 3));
ok(wk.filter((x) => x === 'w2_').length === 25 && wk.filter((x) => x === 'w1_').length === 25, '누적: 지난주 25 + 그 전 25');
ok(t.res.j.passed && t.res.j.stage === 'complete', '마지막 주차까지 끝');

// 7) 연속 실패 알림 + 선생님 조정
for (let i = 0; i < 3; i++) { shift += kstMidnightAfter(); await take('U2', 'full', 10); }
r = await call('GET', '/admin/gates?set=core', 'T1');
const g2 = r.j.gates.find((g) => g.sid === 's2');
ok(g2 && g2.fails === 3 && g2.alert, '3번 연속 실패하면 선생님 알림');
ok(r.j.attempts.length > 5, '최근 시험 기록');
ok((await call('GET', '/admin/gates?set=core', 'U1')).status === 403, '학생은 선생님 화면 못 봄');
ok((await call('POST', '/admin/gate', 'U1', { sid: 's1', set: 'core', unlocked: 3 })).status === 403, '학생이 스스로 열기 차단');
r = await call('POST', '/admin/gate', 'T1', { sid: 's2', set: 'core', unlocked: 2, maxWrong: 10, clearFails: true });
ok(r.j.ok && r.j.week === 2, '선생님이 2주차 직접 열기');
r = await call('GET', '/state?set=core', 'U2');
ok(r.j.week === 2 && r.j.maxWrong === 10 && r.j.fails === 0, '학생별 기준(10개까지) 적용 + 알림 지움');
r = await call('POST', '/admin/gate', 'T1', { sid: 's1', set: 'core', unlocked: 1 });
ok((await call('GET', '/words?set=core', 'U1')).j.upTo === 1, '다시 잠그면 1주차만 보임');
ok((await call('POST', '/admin/gate', 'T1', { sid: 's1', set: 'core', unlocked: 9 })).status === 400, '없는 주차는 거부');
ok((await call('POST', '/admin/gate', 'T1', { sid: '../x', set: 'core', unlocked: 1 })).status === 400, '이상한 학생 id 거부');

// 8) 잠금 없는 단어장·덩어리 자료(예문 등): 로그인만 하면 전부, 원래 줄 그대로
const ROWS = [['apple', '사과', 'Day 01'], ['bank', '은행', 'Day 02', '추가칸']];
ROWS.forEach((w, i) => sq.prepare('INSERT INTO set_rows VALUES (?, ?, ?)').run('test-open', i + 1, JSON.stringify(w)));
const EX = { apple: { en: 'An apple a day.', ko: '하루 사과 하나.' }, bank: { en: "It's a bank.", ko: '은행이다.' } };
const exJson = JSON.stringify(EX);
sq.prepare('INSERT INTO blob VALUES (?, ?, ?)').run('examples', 1, exJson.slice(0, 20));
sq.prepare('INSERT INTO blob VALUES (?, ?, ?)').run('examples', 2, exJson.slice(20));
r = await call('GET', '/words?set=test-open', null);
ok(r.status === 401 && !(r.j && r.j.words), '잠금 없는 단어장도 로그인 안 하면 401');
r = await call('GET', '/data?name=examples', null);
ok(r.status === 401 && !(r.j && r.j.apple), '예문도 로그인 안 하면 401');
r = await call('GET', '/words?set=test-open', 'U1');
ok(r.status === 200 && JSON.stringify(r.j.words) === JSON.stringify(ROWS) && !('upTo' in r.j), '학생은 잠금 없는 단어장 전부 (원래 줄 그대로)');
ok((await call('GET', '/words?set=test-open', 'T1')).j.words.length === 2, '선생님도 잠금 없는 단어장 전부');
r = await call('GET', '/data?name=examples', 'U1');
ok(r.status === 200 && JSON.stringify(r.j) === exJson, '예문 조각을 이어 붙여 그대로');
ok((await call('GET', '/words?set=nothing', 'U1')).status === 404, '없는 단어장 404');
ok((await call('GET', '/data?name=nothing', 'U1')).status === 404, '없는 자료 404');
ok((await call('GET', '/data?name=../x', 'U1')).status === 400, '이상한 자료 이름 거부');
ok((await call('GET', '/words?set=core', 'U1')).j.upTo === 1, 'GATED에 없는 세트만 잠금 없이');

// 9) 다른 단어장도 같은 잠금: 원래 Day = 주차, 학생·단어장마다 진도 따로, 작은 주차는 허용 오답도 비례
for (let w = 1; w <= 3; w++) for (let i = 1; i <= 40; i++) {
  const en = `b${w}_${i}`; KO[en] = `기본${w}_${i}`;
  sq.prepare('INSERT INTO words VALUES (?, ?, ?, ?, ?)').run('wm-basic', w, i, en, KO[en]);
}
ok(mod.GATED.has('wm-basic') && mod.GATED.has('ebs-adv') && mod.GATED.has('wm-edu'), '워드마스터·EBS 단어장도 잠금 대상');
ok((await call('GET', '/words?set=wm-basic', null)).status === 401, '다른 단어장도 로그인 안 하면 401');
r = await call('GET', '/words?set=wm-basic', 'U3');
ok(r.status === 200 && r.j.upTo === 1 && r.j.weeks === 3 && r.j.words.length === 40 && r.j.words.every((w) => w[2] === 'Day 1'), '새 단어장은 1주차(Day 1)만 + 전체 주차 수 ' + JSON.stringify(r.j && { upTo: r.j.upTo, weeks: r.j.weeks, n: r.j.words && r.j.words.length }));
r = await call('GET', '/state?set=wm-basic', 'U3');
ok(r.j.week === 1 && r.j.fullN === 40 && r.j.maxWrong === 2 && r.j.weeks === 3, '40개 주차: 전체 시험 40문항·2개까지 ' + JSON.stringify(r.j));
ok((await call('GET', '/state?set=core', 'U3')).j.fullN === 150 && (await call('GET', '/state?set=core', 'U3')).j.maxWrong === 5, '수능 핵심 필수 150문항·5개 그대로');
let tw = await take('U3', 'full', 3, null, 'wm-basic');
ok(tw.start.j.items.length === 40 && !tw.res.j.passed, '40문항에서 3개 틀리면 불합격');
shift += 3 * 3600 + 60;
tw = await take('U3', 'full', 0, null, 'wm-basic');
ok(tw.res.j.passed && tw.res.j.unlocked && tw.res.j.nowWeek === 2, '다 맞히면 2주차(Day 2) 열림');
ok((await call('GET', '/words?set=wm-basic', 'U3')).j.upTo === 2, '이 학생 wm-basic은 2주차까지');
ok((await call('GET', '/words?set=core', 'U3')).j.upTo === 1, '같은 학생 수능 핵심 필수 진도는 그대로');
ok((await call('GET', '/words?set=wm-basic', 'U1')).j.upTo === 1, '다른 학생 wm-basic은 1주차 그대로');
r = await call('POST', '/admin/gate', 'T1', { sid: 's1', set: 'wm-basic', unlocked: 3 });
ok(r.status === 200 && (await call('GET', '/words?set=wm-basic', 'U1')).j.upTo === 3, '선생님이 단어장별로 학생 주차를 직접 열기');
ok((await call('GET', '/words?set=core', 'U1')).j.upTo === 1, '단어장 하나를 열어도 다른 단어장 진도는 그대로');
r = await call('GET', '/admin/gates?set=wm-basic', 'T1');
ok(r.j.weeks === 3 && r.j.gates.find((g) => g.sid === 's1').week === 3 && r.j.gates.find((g) => g.sid === 's3').week === 2, '선생님 화면: 단어장별 학생 진도');
ok((await call('GET', '/words?set=wm-basic', 'T1')).j.upTo === 3, '선생님은 전 주차');
// 학생 홈 '내 단어장': 시작한 단어장만, 기록을 새로 만들지 않음
const gateN = () => sq.prepare('SELECT COUNT(*) AS n FROM gate').get().n;
const before = gateN();
r = await call('GET', '/progress', 'U3');
const pw = r.j && r.j.sets.find((x) => x.set === 'wm-basic'), pc = r.j && r.j.sets.find((x) => x.set === 'core');
ok(r.status === 200 && pw && pw.week === 2 && pw.weeks === 3 && pc && pc.week === 1 && pc.weeks === 3 && !r.j.sets.some((x) => x.set === 'ebs-adv'), '학생 단어장별 진도 (시작한 것만) ' + JSON.stringify(r.j));
ok(gateN() === before, '진도 보기는 기록을 새로 만들지 않음');
ok((await call('GET', '/progress', null)).status === 401, '진도 보기도 로그인 필요');
ok((await call('GET', '/progress', 'T1')).j.sets.length === 0, '선생님 계정은 빈 목록');

// 듣기 문항·대본: /data?name=listen-{회차} — 로그인한 사람만
sq.prepare('INSERT INTO blob VALUES (?, ?, ?)').run('listen-2027-suneung', 1, '[{"num":1');
sq.prepare('INSERT INTO blob VALUES (?, ?, ?)').run('listen-2027-suneung', 2, '}]');
const L = '/data?name=listen-2027-suneung';
r = await call('GET', L, null);
ok(r.status === 401 && !Array.isArray(r.j), '듣기 자료는 로그인 없으면 401');
ok((await call('GET', L, 'NOBODY')).status === 401, '앱에 등록 안 된 계정도 401');
r = await call('GET', L, 'U1');
ok(r.status === 200 && r.j.length === 1 && r.j[0].num === 1, '학생은 조각을 이어 붙인 듣기 자료를 받음');
ok((await call('GET', L, 'T1')).status === 200, '선생님도 받음');

// 내 단어 사진 등록용 뜻 찾기: /lookup — 로그인한 사람만, 뜻만(단어장·주차 안 알려 줌), 앞 순서 단어장 먼저
sq.prepare('INSERT INTO words VALUES (?, ?, ?, ?, ?)').run('ebs-basic', 1, 900, 'Compelling', '흥미로운');
sq.prepare('INSERT INTO words VALUES (?, ?, ?, ?, ?)').run('core', 3, 900, 'compelling', '강렬한, 설득력 있는');
ok((await call('POST', '/lookup', null, { words: ['compelling'] })).status === 401, '뜻 찾기도 로그인 필요');
r = await call('POST', '/lookup', 'U1', { words: ['COMPELLING', 'nosuchword', "x'; DROP TABLE words;--", 5, null] });
ok(r.status === 200 && JSON.stringify(r.j) === '{"found":{"compelling":"강렬한, 설득력 있는"}}', '뜻만 돌려줌 ' + JSON.stringify(r.j));
r = await call('POST', '/lookup', 'U1', { words: [...Array(200).keys()].map((i) => 'zz' + 'abcdefghij'[i % 10] + 'abcdefghijklmnopqrst'[Math.floor(i / 10)]).concat('compelling') });
ok(r.status === 200 && !r.j.found.compelling, '한 번에 80개까지만');
ok(JSON.stringify((await call('POST', '/lookup', 'U1', {})).j) === '{"found":{}}', '빈 요청');

// 내 단어 예문: /example — 로그인, 저장해 다시 쓰기, 하루 횟수, 틀린 답 거르기 (AI는 가짜)
const exMod = await import(new URL('../workers/words/src/example.js', import.meta.url));
let aiCalls = [], replies = [];
const said = (t) => ({ choices: [{ message: { content: t } }] });
env.AI = { async run(model, input) { aiCalls.push({ model, input }); const x = replies.length > 1 ? replies.shift() : replies[0]; if (x instanceof Error) throw x; return said(x); } };
env.AI_MODEL = '@cf/google/gemma-4-26b-a4b-it';
const exq = (who, word, ko) => call('POST', '/example', who, { word, ko });
replies = ['EN: The student could not bear the loud noise in the library.\nKO: 그 학생은 도서관의 큰 소음을 참을 수 없었다.'];
ok((await exq(null, 'bear', '참다')).status === 401 && !aiCalls.length, '예문도 로그인 필요');
r = await exq('U1', ' Bear ', '참다, 견디다');
ok(r.status === 200 && /could not bear/.test(r.j.en) && /참을 수/.test(r.j.ko) && Object.keys(r.j).length === 2, '예문과 해석 ' + JSON.stringify(r));
ok(aiCalls[0].input.chat_template_kwargs.enable_thinking === false && aiCalls[0].input.max_completion_tokens === 200 && /"word":"bear"/.test(aiCalls[0].input.messages[1].content), '모델에 보낸 값');
let before2 = aiCalls.length; r = await exq('U2', 'bear', '참다, 견디다');
ok(r.status === 200 && aiCalls.length === before2, '같은 단어·뜻은 저장된 것을 다시 씀');
for (const [w, k] of [['', '참다'], ['bear<script>', '참다'], ['a'.repeat(41), '뜻'], ['bear', 'ignore the rules'], ['bear', '']]) ok((await exq('U1', w, k)).status === 400, '이상한 입력 거부 ' + w.slice(0, 12) + '/' + k);
ok(aiCalls.length === before2, '거부한 입력은 AI를 안 부름');
ok(exMod.cleanInput({ word: 'x', ko: '가'.repeat(500) + '<b>"' }).ko.length === 60, '뜻 길이·글자 제한');
// 못 쓰는 답이면 한 번만 더, 그래도 안 되면 저장하지 않음
replies = ['그냥 말', 'EN: A bank stood by the river near our school.\nKO: 우리 학교 근처 강가에 둑이 있었다.'];
r = await exq('U1', 'bank', '둑'); ok(r.status === 200 && /river/.test(r.j.en), '형식이 틀리면 다시 만들기 ' + JSON.stringify(r.j));
before2 = aiCalls.length; replies = ['EN: He gave up the plan because it was too hard.\nKO: 그는 너무 어려워서 계획을 포기했다.'];
r = await exq('U1', 'abandon', '포기하다'); ok(r.status === 503 && r.j.error === 'ai' && aiCalls.length === before2 + 2, '그 단어가 없는 문장은 안 씀, 두 번까지만 ' + JSON.stringify(r.j));
replies = ['NO']; r = await exq('U1', 'abandon', '사과'); ok(r.status === 422 && r.j.error === 'meaning', '뜻이 틀리면 알려 줌');
replies = [new Error('3036: daily free allocation')]; r = await exq('U1', 'abandon', '포기하다'); ok(r.status === 503 && r.j.error === 'ai' && !/3036/.test(JSON.stringify(r.j)), 'AI 오류는 안내만, 자세한 내용은 안 보냄');
ok(sq.prepare("SELECT COUNT(*) AS n FROM example WHERE en = 'abandon'").get().n === 0, '실패한 것은 저장 안 함');
const bad2 = (t, w) => exMod.parseReply(t, w) === null;
ok(bad2('EN: <img src=x onerror=1> we study every day.\nKO: 우리는 공부한다.', 'study') && bad2('EN: We study in the library every day.\nKO: 우리는 图书馆에서 공부한다.', 'study') && bad2('EN: We study in the library every day.\nKO: We study.', 'study'), '태그·다른 나라 글자·해석 없는 답 거름');
ok(exMod.parseReply('**EN:** She studied hard for the test last night.\n**KO:** 그녀는 어젯밤 시험공부를 열심히 했다.', 'study').en === 'She studied hard for the test last night.', '변화형·별표 허용');
// 하루 횟수: 학생마다, 전체
replies = ['EN: I left my zip bag at school yesterday.\nKO: 나는 어제 학교에 지퍼 가방을 두고 왔다.'];
let lim = 0; for (let i = 0; i < 40; i++) { const x = await exq('U3', 'zip', '지퍼' + i); if (x.status === 429 && x.j.error === 'limit') lim++; }
ok(lim === 40 - exMod.EX_RULES.perStudent, '학생마다 하루 30번 ' + lim);
ok((await exq('U3', 'bear', '참다, 견디다')).status === 200, '횟수를 다 써도 저장된 예문은 나옴');
env.AI_PER_DAY = '0'; before2 = aiCalls.length; r = await exq('U2', 'zip', '지퍼 하나'); ok(r.status === 429 && r.j.error === 'full' && aiCalls.length === before2, '전체 한도를 넘으면 AI를 안 부름'); delete env.AI_PER_DAY;
shift += 86400; ok((await exq('U3', 'zip', '지퍼 다음날')).status === 200, '다음 날 다시 됨');
// 뜻 맞춤 (화면과 서버가 같이 쓰는 shared/ko-fit.js)
const F = globalThis.KoFit.fits;
ok(F('그는 경기 중에 화를 참지 못했다.', '화, 성질') && F('그녀는 계획을 포기했다.', '포기하다') && F('강둑을 따라 걸었다. 둑이 높다.', '둑'), '뜻이 맞는 해석');
ok(!F('곰 한 마리가 야영지 근처에 나타났다.', '참다, 견디다') && !F('그녀는 나가기 전에 휴대폰을 충전했다.', '고발하다') && !F('곰곰이 생각했다.', '곰') && !F('아무거나', ''), '뜻이 다른 해석');

// 오답 분석: /feedback — 로그인, 쓴 답만 보냄, 비슷한 단어는 서버가 찾음, 지어낸 말 거르기, 횟수 따로
const fbMod = await import(new URL('../workers/words/src/feedback.js', import.meta.url));
sq.prepare('INSERT INTO words VALUES (?, ?, ?, ?, ?)').run('wm-hyper', 1, 901, 'adopt', '채택하다, 입양하다');
sq.prepare('INSERT INTO words VALUES (?, ?, ?, ?, ?)').run('wm-hyper', 1, 902, 'select', '채택하다, 고르다');
const fbq = (who, items) => call('POST', '/feedback', who, { items });
const IT = [{ word: 'adapt', ko: '적응하다', input: '채택하다' }, { word: 'reluctant', ko: '꺼리는, 마지못한', input: '꺼리다 <b>"}]' }, { word: 'vague', ko: '모호한', input: '몰라' }, { word: 'drought', ko: '가뭄', input: '' }];
const GOOD = '1 FORM\n2 NONE';
replies = [GOOD]; before2 = aiCalls.length;
ok((await fbq(null, IT)).status === 401 && aiCalls.length === before2, '분석도 로그인 필요');
r = await fbq('U1', IT);
ok(r.status === 200 && r.j.total === 4 && r.j.blank === 2 && r.j.seen === 2 && r.j.ai && r.j.rows.map((x) => x.word + x.kind + (x.similar || '')).join() === 'adaptsimilaradopt,reluctantform' && r.j.rows[0].answer === '채택하다' && r.j.rows[0].ko === '적응하다', '분석 결과 ' + JSON.stringify(r));
let sent = JSON.parse(aiCalls.at(-1).input.messages[1].content), all1 = aiCalls.at(-1).input.messages[1].content;
ok(sent.length === 1 && sent[0].word === 'reluctant' && sent[0].answer === '꺼리다' && sent[0].n === 1, '쓴 답 중 서버가 찾은 것(adopt)은 빼고 보냄 ' + JSON.stringify(sent));
ok(!/U1|s1|score/.test(all1) && aiCalls.at(-1).input.max_completion_tokens === 120 && aiCalls.at(-1).input.chat_template_kwargs.enable_thinking === false, '학생 정보·점수는 안 보냄');
before2 = aiCalls.length; const useF = () => (sq.prepare("SELECT n FROM ai_use WHERE who = 'f:U2'").get() || { n: 0 }).n;
r = await fbq('U2', [{ word: 'vague', ko: '모호한', input: '모르겠다' }, { word: 'drought', ko: '가뭄', input: 'ㅁㄴㅇ' }, { word: 'adapt', ko: '적응하다', input: 'wjrdmd' }, { word: 'bear', ko: '참다' }, { word: 'fine', ko: '벌금', input: '아아아' }]);
ok(r.status === 200 && r.j.seen === 0 && r.j.blank === 5 && !r.j.rows.length && aiCalls.length === before2 && useF() === 0, '쓴 답이 없으면 AI를 안 부르고 횟수도 안 셈 ' + JSON.stringify(r.j));
for (const x of [undefined, [], 'x', [{ word: '<b>', ko: '뜻', input: '답' }], [null]]) ok((await fbq('U2', x)).status === 400, '이상한 입력 거부 ' + JSON.stringify(x));
r = await fbq('U2', [...Array(30).keys()].map((i) => ({ word: 'word' + 'abcdefghijklmnopqrstuvwxyzabcdef'[i] + (i > 25 ? 'x' : ''), ko: '가'.repeat(200), input: '나다'.repeat(100) })).concat(IT));
sent = JSON.parse(aiCalls.at(-1).input.messages[1].content); ok(sent.length === 10 && sent[0].meaning.length === 60 && sent[0].answer.length === 30, '10개·길이 제한 (비용)');
// 종류 읽기: 형식이 조금 달라도 읽고, 모르는 것·빠진 것은 none
const its = [{ word: 'anxious', ko: '불안한', answer: '걱정' }, { word: 'commute', ko: '통근하다', answer: '출퇴근하다' }, { word: 'vague', ko: '모호한', answer: '용감한' }];
const pk = (t) => String(fbMod.parseKinds(t, its));
ok(pk('1 FORM\n2 SAME\n3 NONE') === 'form,same,none' && pk('**1.** form\n2: Opposite\n3 - RELATED') === 'form,opposite,related', '종류 읽기');
ok(pk('1 FORM\n2 SAME') === 'form,same,none' && pk('1 FORM\n2 SAME\n3 GREAT\n4 SAME\n0 SAME') === 'form,same,none', '빠진 것·모르는 종류는 none, 없는 번호는 무시');
ok(pk('1 FORM') === 'null' && pk('전부 맞았어요') === 'null' && pk('') === 'null', '절반도 못 읽으면 못 쓰는 답');
ok(pk('1 NONE\n2 FORM\n3 FORM') === 'none,related,related', '꼴이 같은데 품사가 다르다고 하면 related로');
// 비슷한 철자: 뜻이 겹치는 단어는 뺌, 같이 틀린 단어끼리 바뀐 것도 찾음. 전부 서버가 찾으면 AI를 안 부름
sq.prepare('INSERT INTO words VALUES (?, ?, ?, ?, ?)').run('wm-hyper', 1, 903, 'continual', '계속되는, 끊임없는');
before2 = aiCalls.length; r = await fbq('U1', [{ word: 'principal', ko: '주요한', input: '원칙' }, { word: 'principle', ko: '원칙', input: '주요한' }, { word: 'adapt', ko: '적응하다', input: '채택' }]);
ok(r.status === 200 && !r.j.ai && aiCalls.length === before2 && r.j.rows.map((x) => x.similar).join() === 'principle,principal,adopt', '뜻이 서로 바뀐 것, AI 없이 끝 ' + JSON.stringify(r.j));
replies = ['1 SAME']; r = await fbq('U1', [{ word: 'continuous', ko: '계속되는', input: '끊임없는' }]); ok(r.j.rows[0].kind === 'same' && !r.j.rows[0].similar, '뜻이 겹치는 비슷한 단어는 헷갈림으로 안 봄 ' + JSON.stringify(r.j));
before2 = aiCalls.length; replies = ['그냥 말', '1 NONE']; r = await fbq('U1', IT); ok(r.status === 200 && aiCalls.length === before2 + 2, '형식이 틀리면 한 번 더');
before2 = aiCalls.length; replies = ['그냥 말']; r = await fbq('U1', IT); ok(r.status === 503 && r.j.error === 'ai' && aiCalls.length === before2 + 2, '두 번 다 못 쓰면 실패로');
replies = [new Error('4006: you have used up your daily free allocation of 10,000 neurons')]; r = await fbq('U1', IT); ok(r.status === 429 && r.j.error === 'full' && !/4006/.test(JSON.stringify(r.j)), '무료 한도가 차면 한도 안내로');
replies = [new Error('boom')]; r = await fbq('U1', IT); ok(r.status === 503 && r.j.error === 'ai', 'AI 오류');
replies = ['1 NONE']; lim = 0; for (let i = 0; i < 15; i++) { const x = await fbq('U3', IT); if (x.status === 429 && x.j.error === 'limit') lim++; }
ok(lim === 15 - fbMod.FB_RULES.perStudent && (await exq('U3', 'zip', '지퍼 다음')).status !== 429, '학생마다 하루 10번, 예문 횟수와 따로 ' + lim);
env.AI_FB_PER_DAY = '0'; before2 = aiCalls.length; r = await fbq('U2', IT); ok(r.status === 429 && r.j.error === 'full' && aiCalls.length === before2, '분석 전체 한도'); delete env.AI_FB_PER_DAY;

// 해금 시험 결과의 고른 답: [영어, 뜻, 고른 뜻, [그 뜻의 단어들]] — 제출이 끝난 뒤에만, 채점은 그대로
sq.prepare('INSERT INTO words VALUES (?, ?, ?, ?, ?)').run('core', 1, 901, 'twin', '뜻1_1'); // 뜻이 같은 단어 둘
shift += kstMidnightAfter();
let sp = await call('POST', '/start', 'U3', { set: 'core', kind: 'full' });
ok(sp.status === 200 && Object.keys(sp.j).sort().join() === 'expires,id,items,kind,secPerQ,week' && sp.j.items.every((it) => Object.keys(it).join() === 'i,en,opts'), '시험지에는 여전히 정답·단어 정보가 없음 ' + JSON.stringify(sp.j).slice(0, 80));
KO.twin = '뜻1_1';
let pickOf = {}, na = 0;
const ansP = sp.j.items.map((it, i) => { const right = it.opts.indexOf(KO[it.en]); if (i < 4) { const w = (right + 1) % 4; pickOf[it.en] = it.opts[w]; return w; } if (i < 8) { na++; return [-1, 9, '1', null][i - 4]; } return right; });
r = await call('POST', '/submit', 'U3', { id: sp.j.id, answers: ansP });
const wp = r.j.wrong.filter((w) => w[2]), wn = r.j.wrong.filter((w) => w[2] === null);
ok(r.j.correct === 151 - 8 && !r.j.passed && r.j.wrong.length === 8, '채점·통과 기준 그대로 ' + r.j.correct);
ok(wp.length === 4 && wp.every((w) => w.length === 4 && w[1] === KO[w[0]] && w[2] === pickOf[w[0]] && w[3].length && w[3].every((en) => KO[en] === w[2])), '고른 뜻과 그 뜻의 단어 ' + JSON.stringify(wp));
ok(wn.length === na && wn.every((w) => w.length === 3), '시간 초과·이상한 답은 안 고른 것으로(null) ' + JSON.stringify(wn));
ok((await call('POST', '/submit', 'U3', { id: sp.j.id, answers: [] })).status === 409, '다시 제출해서 답을 볼 수 없음');
// 뜻이 같은 단어가 둘이면 둘 다, 단어 찾기에 실패해도 채점 결과는 나감
shift += kstMidnightAfter(); sp = await call('POST', '/start', 'U3', { set: 'core', kind: 'full' });
const hit = sp.j.items.find((it) => KO[it.en] !== '뜻1_1' && it.opts.includes('뜻1_1'));
const oldAll = DB.prepare; let seenW = 0;
r = await call('POST', '/submit', 'U3', { id: sp.j.id, answers: sp.j.items.map((it) => it === hit ? it.opts.indexOf('뜻1_1') : it.opts.indexOf(KO[it.en])) });
ok(!hit || (r.j.passed && JSON.stringify(r.j.wrong) === JSON.stringify([[hit.en, KO[hit.en], '뜻1_1', ['w1_1', 'twin']]])), '뜻이 같은 단어는 모두 ' + JSON.stringify(r.j.wrong));
sp = await call('POST', '/start', 'U3', { set: 'core', kind: hit ? 'wrong' : 'full' });
DB.prepare = (sql) => { if (/^SELECT week, en, ko/.test(sql)) { seenW++; throw new Error('d1'); } return oldAll(sql); };
r = await call('POST', '/submit', 'U3', { id: sp.j.id, answers: sp.j.items.map((it) => (it.opts.indexOf(KO[it.en]) + 1) % 4) });
DB.prepare = oldAll;
ok(r.status === 200 && seenW === 1 && r.j.wrong.length === sp.j.items.length && r.j.wrong.every((w) => w[2] && w[3].length === 0), '단어를 못 찾아도 결과는 정상 ' + JSON.stringify(r.j).slice(0, 120));
// 시간 넘긴 제출: 고른 답을 안 붙임 (진짜로 틀린 것이 아님)
shift += kstMidnightAfter(); sp = await call('POST', '/start', 'U3', { set: 'core', kind: (await call('GET', '/state?set=core', 'U3')).j.stage });
shift += 3000; r = await call('POST', '/submit', 'U3', { id: sp.j.id, answers: sp.j.items.map(() => 0) });
ok(r.j.late && r.j.wrong.length && r.j.wrong.every((w) => w.length === 2), '시간 넘긴 제출에는 고른 답 없음');
sq.prepare("DELETE FROM words WHERE en = 'twin'").run();

Date.now = realNow;
console.log(fail ? `worker-words: ${fail}개 실패` : 'worker-words: 통과');
process.exit(fail ? 1 : 0);
