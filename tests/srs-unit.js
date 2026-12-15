// shared/srs.js (FSRS-6) 검사: ts-fsrs 6.0.1 결과와 같은지 + 예전 기록 변환·채점·수능 당김·리포트 지표
// 사용법: node tests/srs-unit.js [ts-fsrs index.umd.js 경로]  (run.sh가 tests/.cache에 받아 넘김. 경로가 없으면 비교는 건너뜀)
const fs = require('fs'), vm = require('vm'), path = require('path');
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.log('  FAIL', m); } };
const near = (a, b, eps) => Math.abs(a - b) <= (eps || 1e-4);

const ctx = { window: {}, DB: { _wordKey: (w) => String(w).toLowerCase() }, Math, Date };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../shared/srs.js'), 'utf8'), ctx);
const SRS = ctx.window.SRS;

// 1) ts-fsrs와 같은 값
const umd = process.argv[2];
if (umd && fs.existsSync(umd)) {
  const c2 = {}; c2.globalThis = c2; vm.createContext(c2);
  vm.runInContext(fs.readFileSync(umd, 'utf8'), c2);
  const m = c2.FSRS.fsrs({ enable_short_term: false }).model;
  ok(JSON.stringify(Array.from(c2.FSRS.default_w)) === JSON.stringify(SRS.W), '기본 매개변수가 ts-fsrs와 같음');
  let cases = 0;
  for (const g0 of [1, 2, 3]) {
    let mine = null, ref = null;
    const seq = [[g0, 0], [3, 1], [3, 3], [1, 9], [2, 1], [3, 4], [3, 12], [2, 30], [1, 60], [3, 2]];
    for (const [g, el] of seq) {
      mine = SRS.step(mine, g, el);
      ref = m.step({ memoryState: ref, rating: g, elapsedDays: el });
      cases++;
      ok(near(mine.S, ref.stability, 1e-3) && near(mine.D, ref.difficulty, 1e-3), `step g=${g} el=${el}: ${mine.S}/${mine.D} vs ${ref.stability}/${ref.difficulty}`);
      ok(near(SRS.forget(5, mine.S), m.forgettingCurve(ref, 5), 1e-4), '기억률 곡선');
      ok(SRS.ivl(mine.S) === Math.min(365, m.nextInterval(ref, 0.9)), `간격 ${SRS.ivl(mine.S)} vs ${m.nextInterval(ref, 0.9)}`);
    }
  }
  console.log('  ts-fsrs 비교', cases, '단계');
} else console.log('  (ts-fsrs 경로 없음: 비교 건너뜀)');

// 2) 예전 기록 변환: 다음 복습일 유지, 졸업은 30~59일 뒤로
const t = 20437;
const u3 = SRS.upgrade({ s: 3, d: t + 2 }, 'apple', t);
ok(u3.d === t + 2 && u3.S === 7 && u3.L === t - 5 && u3.s === 3, '3단계 변환');
const u6 = SRS.upgrade({ s: 6, d: t + 3600 }, 'pear', t);
ok(u6.d >= t + 30 && u6.d < t + 60 && u6.S === 120 && u6.L <= t, '졸업 기록 변환');
ok(SRS.upgrade(u3, 'apple', t) === u3, '이미 변환된 기록은 그대로');

// 3) 채점·다음 날짜
ok(SRS.grade(false, 1000) === 1 && SRS.grade(true, 9000) === 2 && SRS.grade(true, 3000) === 3, '채점 매핑 (8초)');
const wrong = SRS.next(u3, 1, t, { key: 'apple' });
ok(wrong.d === t + 1 && wrong.f === 1 && wrong.L === t && wrong.S < 7, '틀리면 내일, 틀린 횟수 +1');
const good = SRS.next(u3, 3, t, { key: 'apple' }), hard = SRS.next(u3, 2, t, { key: 'apple' });
ok(good.d > hard.d && hard.d > t + 1 && good.S > 7, '보통 > 어려움 > 내일');
ok(SRS.next({ s: 2, d: t }, true, t, { key: 'x' }).d > t, 'true/false도 받음 (예전 호출 호환)');
const nw = SRS.learn(3, t);
ok(nw.d === t + 1 && nw.n === 1 && nw.s === 1, '새 단어는 내일 첫 복습');

// 4) 수능 당김: 다음 복습일이 수능 14일 전을 넘으면 14~7일 전으로
const exam = t + 40, far = SRS.next({ s: 5, d: t }, 3, t, { key: 'k', exam });
ok(far.d >= exam - 14 && far.d <= exam - 7, '수능 직전 복습으로 당김 (' + (far.d - exam) + ')');
ok(SRS.next({ s: 5, d: t }, 3, t, { key: 'k', exam: t + 5 }).d > t + 5, '수능 2주 안이면 당기지 않음');

// 5) 계획·지표
const words = [['apple', '사과', 'Day 1'], ['pear', '배', 'Day 1'], ['kiwi', '키위', 'Day 2'], ['lime', '라임', 'Day 2']];
const srs = { apple: { s: 1, d: t - 3 }, pear: { s: 4, d: t + 5 } };
const p = SRS.plan(words, srs, null, t);
ok(p.dueTotal === 1 && p.seen === 2 && p.mastered === 1 && p.fresh.length === 0, '계획: 복습 1개, 새 단어 잠금');
const f = SRS.forecast(words, srs, t + 3, t);
ok(f.total === 4 && f.seen === 2 && f.expected >= 1 && f.expected <= 2 && f.pct <= 50, '시험일 예상 기억');
const sf = SRS.suneungForecast(words, srs, t + 100, t);
ok(sf.planned === Math.round(4 * 0.9) && sf.afterWeekOff <= sf.now, '수능 예상(계획대로)·1주 쉬면');
ok(SRS.dayOf('1970-01-02') === 1 && SRS.dayOf('x') === null, '날짜 변환');

console.log(fail ? `srs-unit: ${fail}개 실패` : 'srs-unit: 통과');
process.exit(fail ? 1 : 0);
