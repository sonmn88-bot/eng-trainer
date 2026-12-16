// 보안 규칙 검사(브라우저 없이): 관리 기록 roster/는 관리자만, 학생은 자기 것도 못 읽고 못 씀
// tests/run.sh가 에뮬레이터 안에서 실행
const fs = require('fs'), path = require('path');
const NS = 'ns=eng-trainer-65cac-default-rtdb', DBU = 'http://127.0.0.1:9000', AUTHU = 'http://127.0.0.1:9099';
let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
const db = async (p, opt = {}) => {
  const auth = opt.owner ? 'Bearer owner' : null;
  const q = opt.token ? `&auth=${opt.token}` : '';
  const r = await fetch(`${DBU}/${p}.json?${NS}${q}`, { method: opt.method || 'GET', body: opt.body, headers: auth ? { Authorization: auth } : {} });
  return r.status;
};
const signUp = async (email) => {
  const r = await fetch(`${AUTHU}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'pw123456', returnSecureToken: true }) });
  const j = await r.json(); return { uid: j.localId, token: j.idToken };
};
(async () => {
  console.log('\n## 관리 기록 보안 규칙');
  await fetch(`${AUTHU}/emulator/v1/projects/eng-trainer-65cac/accounts`, { method: 'DELETE' });
  const stu = await signUp('s1@students.eng-trainer.app'), adm = await signUp('t@eng-trainer.app');
  await db('.settings/rules', { owner: true, method: 'PUT', body: '{"rules":{".read":true,".write":true}}' });
  await db('', { owner: true, method: 'PUT', body: JSON.stringify({
    admins: { [adm.uid]: true }, uids: { [stu.uid]: { id: 's1' } },
    students: { s1: { id: 's1', name: 'A', uid: stu.uid } },
    roster: { s1: { memo: 'm', payments: { p: { date: '2026-12-01', count: 4 } } } },
  }) });
  await db('.settings/rules', { owner: true, method: 'PUT', body: fs.readFileSync(path.join(__dirname, '../database.rules.json'), 'utf8') });
  ok((await db('students/s1', { token: stu.token })) === 200, '학생 자기 기록 읽기 허용(기존 그대로)');
  for (const p of ['roster/s1', 'roster/s1/memo', 'roster/s1/payments', 'roster']) {
    const c = await db(p, { token: stu.token });
    ok(c === 401 || c === 403, `학생 ${p} 읽기 차단 (${c})`);
  }
  const w = await db('roster/s1/memo', { token: stu.token, method: 'PUT', body: '"x"' });
  ok(w === 401 || w === 403, `학생 roster 쓰기 차단 (${w})`);
  const n = await db('roster/s1', { method: 'GET' });
  ok(n === 401 || n === 403, `로그인 없이 읽기 차단 (${n})`);
  ok((await db('roster/s1', { token: adm.token })) === 200, '관리자 읽기 허용');
  ok((await db('roster/s1/lessons/x', { token: adm.token, method: 'PUT', body: '{"date":"2026-12-02","status":"done"}' })) === 200, '관리자 쓰기 허용');
  console.log(fail ? `rules-roster: ${fail}개 실패` : 'rules-roster: 통과');
  process.exit(fail ? 1 : 0);
})();
