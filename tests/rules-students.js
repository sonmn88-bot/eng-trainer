// 보안 규칙 검사(브라우저 없이): 학생 기록 쓰기 제한 + 첫 입장 1회용 코드
// tests/run.sh가 에뮬레이터 안에서 실행
const fs = require('fs'), path = require('path');
const NS = 'ns=eng-trainer-65cac-default-rtdb', DBU = 'http://127.0.0.1:9000', AUTHU = 'http://127.0.0.1:9099';
let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
const req = async (p, opt = {}) => {
  const q = opt.token ? `&auth=${opt.token}` : '';
  const r = await fetch(`${DBU}/${p}.json?${NS}${q}`, { method: opt.method || 'GET', body: opt.body === undefined ? undefined : JSON.stringify(opt.body),
    headers: opt.owner ? { Authorization: 'Bearer owner' } : {} });
  return r.status;
};
const put = (p, body, token) => req(p, { method: 'PUT', body, token });
const patch = (p, body, token) => req(p, { method: 'PATCH', body, token });
const signUp = async (email) => {
  const r = await fetch(`${AUTHU}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'pw123456', returnSecureToken: true }) });
  const j = await r.json(); return { uid: j.localId, token: j.idToken };
};
const D = '@students.eng-trainer.app';
(async () => {
  console.log('\n## 학생 기록·첫 입장 보안 규칙');
  await fetch(`${AUTHU}/emulator/v1/projects/eng-trainer-65cac/accounts`, { method: 'DELETE' });
  const s1 = await signUp('s1' + D), adm = await signUp('t@eng-trainer.app');
  const s2 = await signUp('s2' + D), s2v = await signUp('s2.v1' + D), evil = await signUp('s2@evil.example'), evilV = await signUp('s2.vx@evil.example');
  await req('.settings/rules', { owner: true, method: 'PUT', body: { rules: { '.read': true, '.write': true } } });
  await req('', { owner: true, method: 'PUT', body: {
    admins: { [adm.uid]: true }, uids: { [s1.uid]: { id: 's1' } },
    students: { s1: { id: 's1', name: 'A', uid: s1.uid, loginKey: 'A' }, s2: { id: 's2', name: 'B', loginKey: 'B' }, s3: { id: 's3', name: 'C', loginKey: 'C' } },
    invites: { s2: 'ABCDEFGH' },
  } });
  await fetch(`${DBU}/.settings/rules.json?${NS}`, { method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: fs.readFileSync(path.join(__dirname, '../database.rules.json'), 'utf8') });
  const no = (c) => c === 401 || c === 403;

  // 1) 학생 기록: 학습 칸만
  ok(no(await put('students/s1/name', '<img src=x onerror=alert(1)>', s1.token)), '학생이 자기 이름 바꾸기 차단');
  ok(no(await put('students/s1/memo', '<b>x</b>', s1.token)), '학생이 메모 칸 쓰기 차단');
  ok(no(await put('students/s1', { id: 's1', uid: s1.uid }, s1.token)), '학생이 자기 기록 통째 덮어쓰기 차단');
  ok(no(await put('students/s1/uid', 'other', s1.token)), '학생이 연결된 uid 바꾸기 차단');
  ok(no(await put('students/s1/loginKey', 'Z', s1.token)), '학생이 로그인 키 바꾸기 차단');
  ok(no(await patch('students/s1', { lastSeen: '<img src=x>' }, s1.token)), '마지막 접속 칸에 날짜 아닌 글 차단');
  ok(no(await put('students/s1/weakWords/k/wrong', '<b>', s1.token)), '약점 단어 숫자 칸에 글 차단');
  ok(await patch('students/s1', { lastSeen: new Date().toISOString(), sessionToken: Date.now() + '_ab12cd' }, s1.token) === 200, '접속 시각·세션 저장 허용');
  ok(await patch('students/s1', { studyTime: 5, lastActive: Date.now() }, s1.token) === 200, '학습 시간 저장 허용');
  ok(await patch('students/s1/streak', { count: 2, lastDate: '2026-12-17', max: 3 }, s1.token) === 200, '연속 학습 저장 허용');
  ok(await patch('students/s1/weakWords/YWJh', { word: "o'clock", ko: '~시', wrong: 1, right: 0, streak: 0, lastStudied: Date.now() }, s1.token) === 200, '약점 단어 저장 허용');
  ok(await patch('students/s1/correctWords', { abandon: Date.now() }, s1.token) === 200, '맞힌 단어 저장 허용');
  ok(await patch('students/s1/srs', { abandon: { s: 2, d: 1 } }, s1.token) === 200, '복습 단계 저장 허용');
  ok(await put('students/s1/srsDay', { day: 1, newDone: 0 }, s1.token) === 200 && await put('students/s1/srsInit', true, s1.token) === 200, '복습 날짜·시작 표시 저장 허용');
  ok(await patch('students/s1', { password: null, loginKey: 'A' }, s1.token) === 200, '첫 입장 마무리(옛 비번 지우기·같은 로그인 키) 허용');
  ok(await put('students/s1/weakWords', null, s1.token) === 200, '약점 단어 비우기 허용');
  ok(no(await patch('students/s3', { lastSeen: new Date().toISOString() }, s1.token)), '다른 학생 기록 쓰기 차단');
  ok(await patch('students/s1', { name: 'A2', memo: 'm' }, adm.token) === 200, '선생님은 이름 등 모든 칸 쓰기 허용');

  // 2) 첫 입장: 1회용 코드 + 정확한 이메일
  const claim = (who, code, sid = 's2') => patch('', { [`students/${sid}/uid`]: who.uid, [`claims/${sid}`]: { uid: who.uid, code } }, who.token);
  ok(no(await req('invites/s2', { token: s1.token })), '학생은 입장 코드 못 읽음');
  ok(no(await req('claims/s2', { token: s1.token })), '학생은 입장 기록 못 읽음');
  ok(no(await put('invites/s2', 'ZZZZZZZZ', s2.token)), '학생이 입장 코드 바꾸기 차단');
  ok(no(await put('students/s2/uid', s2.uid, s2.token)), '코드 없이 uid만 붙이기 차단');
  ok(no(await claim(s2, 'ZZZZZZZZ')), '틀린 코드로 연결 차단');
  ok(no(await claim(evil, 'ABCDEFGH')), '맞는 코드여도 다른 도메인 이메일(s2@evil) 차단');
  ok(no(await claim(evilV, 'ABCDEFGH')), '맞는 코드여도 다른 도메인 이메일(s2.vx@evil) 차단');
  ok(no(await claim(s1, 'ABCDEFGH')), '다른 학생 계정(s1)으로 s2 연결 차단');
  ok(no(await claim(s2, 'ABCDEFGH', 's3')), '코드가 없는 학생(s3)은 연결 차단');
  ok(await claim(s2v, 'ABCDEFGH') === 200, '맞는 코드 + 학생 이메일(초기화 버전)로 연결 허용');
  ok(no(await claim(s2, 'ABCDEFGH')), '이미 연결된 학생은 같은 코드로 다시 연결 못 함');
  console.log(fail ? `rules-students: ${fail}개 실패` : 'rules-students: 통과');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
