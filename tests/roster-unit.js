// shared/roster.js 검사: 남은 회차(4회 묶음·여러 달 선불·결석 이월), 보호자 안내, 수업료 CSV
const R = require('../shared/roster.js');
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.log('  FAIL', m); } };
const r = {
  billing: { per: 4 },
  payments: { a: { date: '2026-12-01', count: 4, amount: 200000, method: '계좌이체' } },
  lessons: {
    l1: { date: '2026-12-02', status: 'done', note: '단어 1주차' },
    l2: { date: '2026-12-04', status: 'absent' },
    l3: { date: '2026-12-09', status: 'makeup', next: '2주차' },
    l4: { date: '2026-12-11', status: 'absentc' },
    l5: { date: '2026-12-12', status: 'cancel' },
  },
};
let s = R.summary(r);
ok(s.paid === 4 && s.used === 3 && s.left === 1 && s.state === 'soon', '이월·취소는 빼고 3회 차감 → 남은 1회(곧)');
ok(s.lessons.map((l) => l.seq).join() === '1,,2,3,', '차감된 수업만 번호');
r.lessons.l6 = { date: '2026-12-16', status: 'done' };
s = R.summary(r);
ok(s.left === 0 && s.state === 'due' && s.lessons[5].inBlock === 4, '4회 다 쓰면 받을 차례, 묶음 4/4');
r.lessons.l7 = { date: '2026-12-18', status: 'done' };
s = R.summary(r);
ok(s.left === -1 && s.state === 'due' && s.lessons[6].inBlock === 1, '먼저 수업하고 나중에 받는 경우 음수');
r.payments.b = { date: '2026-12-18', count: 12, amount: 600000 };
s = R.summary(r);
ok(s.paid === 16 && s.left === 11 && s.state === 'ok', '3달 선불 12회 → 남은 11회');
ok(R.summary({}).left === 0 && R.summary({}).state === 'due', '빈 기록');
const rep = R.parentReport('범준', r, '2026-12-08', '2026-12-14');
ok(/12\/09 보강/.test(rep) && /다음 시험 범위: 2주차/.test(rep) && /남은 수업: 11회/.test(rep) && !/12\/02/.test(rep), '보호자 주간 안내는 그 주 수업만');
const inc = R.yearIncome({ s1: r, s2: { payments: { x: { date: '2025-12-30', count: 4, amount: 1 } } } }, { s1: '범준' }, 2026);
ok(inc.rows.length === 2 && inc.total === 800000, '올해 수업료만 합계');
const csv = R.incomeCsv(inc);
ok(csv.charCodeAt(0) === 0xfeff && /합계,,,800000/.test(csv) && /2026-12-01,범준,4,200000,계좌이체/.test(csv), 'CSV(엑셀 한글용 BOM)');
ok(/"a,b"/.test(R.incomeCsv({ rows: [{ date: 'd', name: 'a,b', count: 1, amount: 0 }], total: 0 })), 'CSV 쉼표 감싸기');
console.log(fail ? `roster-unit: ${fail}개 실패` : 'roster-unit: 통과');
process.exit(fail ? 1 : 0);
