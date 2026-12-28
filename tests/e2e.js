// 실동작 검사: Firebase 에뮬레이터 + 실제 화면(Playwright)으로 로그인·보안 규칙·북마크·메시지 읽음을 확인
// tests/run.sh 가 에뮬레이터와 정적 서버를 띄운 뒤 실행한다. 운영 DB에는 접속하지 않는다.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BASE = process.env.BASE_URL || 'http://localhost:8765';
const SDK = process.env.FIREBASE_SDK_DIR;                  // firebase@10.12.0 패키지 폴더 (run.sh가 준비)
const NS = 'ns=eng-trainer-65cac-default-rtdb';
const DBU = 'http://127.0.0.1:9000';
const AUTHU = 'http://127.0.0.1:9099';
const STRICT = fs.readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8');
const OPEN = '{"rules":{".read":true,".write":true}}';

let pass = 0, fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); c ? pass++ : fail++; };
const rest = async (p, opt = {}) => {
  const r = await fetch(`${DBU}/${p}.json?${NS}`, {
    method: opt.method || 'GET', body: opt.body,
    headers: opt.owner ? { Authorization: 'Bearer owner' } : {},
  });
  return [r.status, await r.text()];
};
const getJ = async (p) => JSON.parse((await rest(p, { owner: true }))[1]);
const setRules = (r) => rest('.settings/rules', { owner: true, method: 'PUT', body: r });
async function reset(seed) {
  await setRules(OPEN);
  await rest('', { owner: true, method: 'PUT', body: JSON.stringify(seed) });
  await fetch(`${AUTHU}/emulator/v1/projects/eng-trainer-65cac/accounts`, { method: 'DELETE' });
}

let browser;
async function page() {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await c.addInitScript(() => { window.__FB_EMU = true; window.WORDS_API_OVERRIDE = ''; localStorage.setItem('onboarding_done', '1'); });
  await c.route(/gstatic\.com\/firebasejs\/10\.12\.0\/(.*)$/, (r) =>
    r.fulfill({ path: path.join(SDK, r.request().url().split('/10.12.0/')[1]), contentType: 'application/javascript' }));
  await c.route(/^https:\/\/(cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com)/, (r) => r.abort());
  if (process.env.H2P_FILE) await c.route(/cdnjs\.cloudflare\.com\/ajax\/libs\/html2pdf\.js\/0\.10\.1\/html2pdf\.bundle\.min\.js$/, (r) => r.fulfill({ path: process.env.H2P_FILE, contentType: 'application/javascript' }));
  const p = await c.newPage();
  p._errs = [];
  p.on('pageerror', (e) => p._errs.push(e.message));
  p.on('dialog', (d) => d.accept());
  return p;
}
async function studentLogin(p, name, pw, pw2, code) {
  await p.goto(BASE + '/index.html'); await p.waitForTimeout(1500);
  await p.fill('#stu-input', name); await p.fill('#stu-pw-input', pw);
  await p.evaluate(() => doStuLogin()); await p.waitForTimeout(1500);
  if (pw2) { if (code) await p.fill('#stu-code-input', code); await p.fill('#stu-pw2-input', pw2); await p.evaluate(() => doStuLogin()); }
  await p.waitForTimeout(2500);
  return p.isVisible('#view-main');
}
async function teacherToDashboard(p, pw) {
  await p.goto(BASE + '/index.html'); await p.waitForTimeout(1500);
  await p.evaluate((pw) => { goTeacher(); document.getElementById('pw-input').value = pw; doLogin(); }, pw);
  await p.waitForURL(/teacher\.html/, { timeout: 15000 }).catch(() => {});
  await p.waitForTimeout(2500);
  return p.url().includes('teacher.html');
}

const BASE_SEED = {
  settings: { appName: 'T', teacherPw: 'tpw1234' },
  students: {
    stu_1: { id: 'stu_1', name: '가나다', password: 'abcd' },
    stu_2: { id: 'stu_2', name: '라마바' },
    stu_3: { id: 'stu_3', name: '사아자', password: '9999' },
  },
  results: { stu_1: { r1: { setId: 'core', score: 80, total: 20 } }, stu_2: { r1: { setId: 'core', score: 50, total: 20 } } },
  notice: { text: '공지' },
};

async function securitySuite() {
  console.log('\n## 로그인·보안 전환');
  await reset(BASE_SEED);
  // 전환 전: 학생이 먼저 들어와도 계정이 생겨야 함
  ok(!(await studentLogin(await page(), '사아자', '0000')), '전환 전: 기존 비번 틀리면 거부');
  ok(await studentLogin(await page(), '사아자', '9999'), '전환 전: 기존 비번으로 입장 + 계정 자동 생성');
  const t = await page();
  await t.goto(BASE + '/index.html'); await t.waitForTimeout(1500);
  ok((await t.evaluate(() => DB.teacherLogin('wrong'))) === false, '선생님 틀린 비번 거부');
  ok(await teacherToDashboard(t, 'tpw1234'), '선생님 첫 로그인(계정 자동 생성) → 선생님 화면');
  await t.evaluate(() => runAuthMigration()); await t.waitForTimeout(6000);
  const msg = await t.evaluate(() => document.getElementById('migrate-msg').textContent);
  ok(/계정 생성 1명/.test(msg) && /첫 입장 때 설정 1명/.test(msg) && /이미 전환 1명/.test(msg), '보안 전환 결과: ' + msg.replace(/\s+/g, ' '));
  const st = await getJ('students');
  ok(!st.stu_1.password && !st.stu_3.password && st.stu_1.uid && st.stu_3.uid && !st.stu_2.uid, 'DB에서 평문 비번 삭제 + uid 연결');
  ok((await rest('settings/teacherPw', { owner: true }))[1] === 'null', '선생님 평문 비번 삭제');
  ok(!t._errs.length, '선생님 화면 오류 없음 ' + t._errs.join('|'));

  console.log('\n## 엄격 규칙');
  await setRules(STRICT);
  for (const [pth, want] of [['students', false], ['results', false], ['loginIndex', false], ['settings', false], ['notice', false]]) {
    const [c] = await rest(pth);
    ok(want ? c === 200 : (c === 401 || c === 403), `로그인 없이 ${pth} 읽기 ${want ? '허용' : '차단'} (${c})`);
  }
  const [c3, v3] = await rest('loginIndex/' + encodeURIComponent(encodeURIComponent('가나다')));
  ok(c3 === 200 && v3.includes('stu_1'), '이름 하나 조회는 허용');
  const a = await page();
  ok(!(await studentLogin(a, '가나다', 'zzzz')) && /틀렸/.test(await a.textContent('#stu-err')), '학생 틀린 비번 → 오류');
  ok(await studentLogin(a, '가나다', 'abcd'), '학생 A 입장');
  ok(await a.evaluate(async () => { try { await DB.getResults('stu_1'); return true; } catch (e) { return false; } }), 'A 자기 기록 읽기');
  ok(await a.evaluate(async () => { try { await DB.getResults('stu_2'); return false; } catch (e) { return /permission/i.test(e.message); } }), 'A가 다른 학생 기록 읽기 차단');
  ok(await a.evaluate(async () => { try { await DB.saveResult('stu_2', { x: 1 }); return false; } catch (e) { return true; } }), 'A가 다른 학생 이름으로 쓰기 차단');
  ok(await a.evaluate(async () => { try { const { db, ref, set } = await initDB(); await set(ref(db, 'admins/' + (await DB.currentUid())), true); return false; } catch (e) { return true; } }), '학생이 스스로 관리자 등록 차단');
  await a.reload(); await a.waitForTimeout(3000);
  ok(await a.isVisible('#view-main'), '새로고침해도 로그인 유지');
  await a.goto(BASE + '/vocab.html?stu=stu_1&name=x'); await a.waitForTimeout(2000);
  ok((await a.evaluate(async () => { try { await DB.saveResult('stu_1', { setId: 'core', score: 90, total: 20 }); await DB.markCorrect('stu_1', 'abandon'); return true; } catch (e) { return e.message; } })) === true, '단어 학습 화면에서 자기 기록·맞힌 단어 저장');
  ok(!a._errs.length, '학생 화면 오류 없음 ' + a._errs.join('|'));
  const b = await page();
  await b.goto(BASE + '/index.html'); await b.waitForTimeout(1500);
  await b.fill('#stu-input', '라마바'); await b.fill('#stu-pw-input', '1111');
  await b.evaluate(() => doStuLogin()); await b.waitForTimeout(1500);
  ok(await b.isVisible('#stu-pw2-wrap') && await b.isVisible('#stu-code-input'), '비번 없던 학생 첫 입장 → 입장 코드·확인칸 표시');
  await b.fill('#stu-pw2-input', '1111'); await b.evaluate(() => doStuLogin()); await b.waitForTimeout(1500);
  ok(/입장 코드/.test(await b.textContent('#stu-err')) && !(await b.isVisible('#view-main')), '입장 코드 없이는 첫 입장 안 됨');
  // 선생님이 입장 코드를 만들어 줌 (관리자만)
  const tc = await page();
  ok(await teacherToDashboard(tc, 'tpw1234'), '선생님 로그인(입장 코드 발급용)');
  const code2 = await tc.evaluate(() => DB.issueInvite('stu_2'));
  ok(/^[A-HJ-KMNP-Z2-9]{8}$/.test(code2), '입장 코드 8자리, 헷갈리는 글자 없음 (' + code2 + ')');
  ok(await a.evaluate(async () => { try { await DB.getInvite('stu_2'); return false; } catch (e) { return /permission/i.test(e.message); } }), '학생은 다른 학생 입장 코드 못 읽음');
  await b.fill('#stu-code-input', 'ABCDEFGH'); await b.fill('#stu-pw2-input', '1111'); await b.evaluate(() => doStuLogin()); await b.waitForTimeout(2500);
  ok(/입장 코드가 맞지 않/.test(await b.textContent('#stu-err')) && !(await b.isVisible('#view-main')), '틀린 입장 코드 → 거부');
  ok((await b.evaluate(() => DB.currentUid())) == null, '틀린 코드면 방금 만든 계정은 지워지고 로그아웃');
  await b.fill('#stu-code-input', code2.toLowerCase()); await b.fill('#stu-pw-input', '1111'); await b.fill('#stu-pw2-input', '1111'); await b.evaluate(() => doStuLogin()); await b.waitForTimeout(2500);
  ok(await b.isVisible('#view-main'), '맞는 입장 코드(소문자도 됨) + 비번 만들고 입장');
  ok(!(await studentLogin(await page(), '라마바', '2222')), '계정 생긴 뒤엔 다른 비번으로 못 들어감');
  const x = await page();
  await studentLogin(x, '없는학생', '1');
  ok(/등록되지 않은/.test(await x.textContent('#stu-err')), '없는 이름 안내');
  const t2 = await page();
  ok(await teacherToDashboard(t2, 'tpw1234'), '엄격 규칙에서 선생님 로그인');
  ok(await t2.evaluate(async () => Object.keys(await DB.getStudents()).length === 3), '선생님 학생 전체 읽기');
  const code3 = await t2.evaluate(() => DB.resetStudentLogin('stu_2'));
  ok(!(await studentLogin(await page(), '라마바', '5555', '5555', code2)), '비번 초기화하면 예전 입장 코드는 무효');
  ok(await studentLogin(await page(), '라마바', '5555', '5555', code3), '비번 초기화 후 새 입장 코드로 학생이 새로 만들고 입장');
  // ── 코드 리뷰에서 찾은 문제들 (재발 방지) ──
  const [newId, code4] = await t2.evaluate(async () => { const id = await DB.createStudent('차카타'); await DB.registerLogin(id, '차카타'); return [id, await DB.issueInvite(id)]; });
  ok(await a.evaluate(async (id) => { try { const { db, ref, set } = await initDB(); await set(ref(db, 'students/' + id + '/uid'), await DB.currentUid()); return false; } catch (e) { return true; } }, newId),
    '다른 학생(아직 첫 입장 전) 계정에 내 uid를 붙여 가로채기 차단');
  // 이름(=학생 ID)만 아는 사람이 다른 도메인 이메일이나 정확한 이메일로 계정을 만들어도, 입장 코드 없이는 연결 못 함
  const signUp = async (email, pw) => (await (await fetch(`${AUTHU}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: pw, returnSecureToken: true }) })).json());
  const claimAs = async (tok, uid, code) => (await fetch(`${DBU}/.json?${NS}&auth=${tok}`, { method: 'PATCH',
    body: JSON.stringify({ ['students/' + newId + '/uid']: uid, ['claims/' + newId]: { uid, code } }) })).status;
  const evil = await signUp(newId + '@evil.example', 'x123456');
  ok((await claimAs(evil.idToken, evil.localId, code4)) !== 200, '맞는 코드여도 다른 도메인 이메일로는 연결 차단');
  const evil2 = await signUp(newId + '.v9@students.eng-trainer.app', 'x123456');
  ok((await claimAs(evil2.idToken, evil2.localId, 'ZZZZZZZZ')) !== 200, '학생 이메일 모양이어도 틀린 코드면 연결 차단');
  ok((await claimAs(evil2.idToken, evil2.localId, undefined)) !== 200, '코드 없이 연결 차단');
  await signUp(newId + '@students.eng-trainer.app', 'etrn::7777');
  ok(await studentLogin(await page(), '차카타', '7777', '7777', code4), '첫 입장이 계정만 만들고 끊겼어도 같은 비번+코드로 다시 하면 연결됨');
  // 학생 기록 쓰기 제한: 이름·메모 등은 선생님만, 학생은 학습 기록 칸만
  const own = async (fn) => a.evaluate(fn);
  ok(await own(async () => { try { await DB.saveStudent('stu_1', { name: '<img src=x onerror=alert(1)>' }); return false; } catch (e) { return /permission/i.test(e.message); } }), '학생이 자기 이름을 바꾸는 쓰기 차단');
  ok(await own(async () => { try { await DB.saveStudent('stu_1', { memo: '<b>x</b>' }); return false; } catch (e) { return /permission/i.test(e.message); } }), '학생이 자기 메모 칸 쓰기 차단');
  ok(await own(async () => { try { const { db, ref, set } = await initDB(); await set(ref(db, 'students/stu_1'), { id: 'stu_1' }); return false; } catch (e) { return /permission/i.test(e.message); } }), '학생이 자기 기록 통째 덮어쓰기 차단');
  ok(await own(async () => { try { await DB.saveStudent('stu_1', { lastSeen: '<img src=x onerror=alert(1)>' }); return false; } catch (e) { return /permission/i.test(e.message); } }), '마지막 접속 칸에 날짜 아닌 글 차단');
  ok(await own(async () => { try { await DB.saveStudent('stu_1', { lastSeen: new Date().toISOString(), sessionToken: Date.now() + '_ab12cd' }); await DB.addStudyTime('stu_1', 3); await DB.updateStreak('stu_1');
    await DB.updateWeakWord('stu_1', 'abandon', '버리다', false); await DB.markCorrect('stu_1', 'abandon'); await DB.saveSrs('stu_1', { abandon: { s: 2, d: 1 } }); await DB.saveSrsDay('stu_1', { day: 1, newDone: 0 }); await DB.markSrsInit('stu_1'); await DB.clearAllWeakWords('stu_1'); return true; } catch (e) { return e.message; } }) === true,
    '학생 학습 기록(접속·학습시간·연속·약점·맞힌 단어·복습) 쓰기는 그대로 됨');
  // 선생님 화면: 학생이 쓸 수 있는 칸에 코드가 들어가도 실행되지 않음
  const X = '<img src=x onerror="window.__xss=(window.__xss||0)+1">';
  await rest('students/stu_3/weakWords/x1', { owner: true, method: 'PUT', body: JSON.stringify({ word: X, ko: X, wrong: 3, right: 0, streak: 0, lastStudied: Date.now() }) });
  await rest('results/stu_3/rx', { owner: true, method: 'PUT', body: JSON.stringify({ setId: X, mode: X, score: 10, total: 20, words: [X], date: new Date().toISOString() }) });
  await rest('profiles/stu_3', { owner: true, method: 'PUT', body: JSON.stringify({ nickname: X, avatar: X, title: X }) });
  await rest('myWords/stu_3/w1', { owner: true, method: 'PUT', body: JSON.stringify({ word: X, ko: X }) });
  const tx = await page();
  ok(await teacherToDashboard(tx, 'tpw1234'), '선생님 화면 다시 열기(코드 주입 검사)');
  await tx.waitForTimeout(2500);
  await tx.evaluate(() => { try { showStuDetail('stu_3'); } catch (e) {} });
  await tx.waitForTimeout(3000);
  for (const tab of ['students', 'analysis', 'exam', 'settings']) { await tx.evaluate((t) => { try { switchT(t); } catch (e) {} }, tab); await tx.waitForTimeout(1500); }
  ok(!(await tx.evaluate(() => window.__xss)), '학생 기록에 넣은 코드가 선생님 화면에서 실행 안 됨');
  await t2.evaluate(() => DB.migrateAllToAuth());
  const li = await getJ('loginIndex/' + encodeURIComponent(encodeURIComponent('라마바'))); // DB 키 자체가 URI 인코딩이라 REST 경로는 한 번 더
  ok(li && li.ver === 1 && li.ready === true, '보안 전환을 다시 실행해도 초기화된 학생 버전 유지 (ver ' + (li && li.ver) + ')');
  ok(await studentLogin(await page(), '라마바', '5555'), '…그 학생은 새 비번으로 계속 입장');
  await rest('students/stu_noname', { owner: true, method: 'PUT', body: JSON.stringify({ id: 'stu_noname' }) });
  const liBefore = Object.keys(await getJ('loginIndex')).length;
  const resetMsg = await t2.evaluate(() => DB.resetStudentLogin('stu_noname').then(() => 'ok', (e) => e.message));
  ok(resetMsg !== 'ok' && Object.keys(await getJ('loginIndex')).length === liBefore, '이름 없는 학생 초기화는 막히고 로그인 목록 유지');
  ok(await t2.evaluate(() => DB.registerLogin('stu_3', '가나다').then(() => false, () => true)), '다른 학생 이름으로 로그인 등록 시 거부');
  ok(await a.evaluate(() => DB.changeMyPassword('wrong', 'abcd22').then(() => false, () => true)), '학생 비번 변경: 현재 비번 틀리면 거부');
  ok(await a.evaluate(() => DB.changeMyPassword('abcd', 'abcd22').then(() => true, (e) => e.code)) === true, '학생 비번 변경: 현재 비번 맞으면 변경');
  ok(await studentLogin(await page(), '가나다', 'abcd22'), '…새 비번으로 입장');
  // ── 오류 기록·전체 백업 ──
  await a.evaluate(() => DB.logError('테스트', new Error('테스트 오류 123')));
  await a.waitForTimeout(1500);
  const day = new Date().toISOString().slice(0, 10);
  const errs = Object.values((await getJ('errors/' + day)) || {});
  ok(errs.some((e) => e.msg === '테스트 오류 123' && e.page && e.t), '학생 화면 오류가 errors/{날짜}에 기록됨');
  const [ce] = await rest('errors/' + day + '/x', { method: 'PUT', body: JSON.stringify({ t: 1, msg: 'x', page: 'p' }) });
  ok(ce === 401 || ce === 403, '로그인 없이 오류 기록 쓰기 차단 (' + ce + ')');
  ok(await a.evaluate(async (day) => { try { const { db, ref, set } = await initDB(); await set(ref(db, 'errors/' + day + '/zz'), { t: 1, msg: 'x', page: 'p', extra: 'no' }); return false; } catch (e) { return true; } }, day), '정해진 항목 외 필드는 거부');
  ok(await a.evaluate(async () => { try { await DB.getErrors(7); return false; } catch (e) { return true; } }), '학생은 오류 기록을 읽을 수 없음');
  await t2.evaluate(() => { switchT('settings'); }); await t2.waitForTimeout(2000);
  ok(/테스트 오류 123/.test(await t2.textContent('#error-list')), '선생님 설정 탭에 최근 오류 표시');
  const dump = await t2.evaluate(async () => { const d = await DB.exportAll(); return Object.keys(d); });
  ok(['students', 'results', 'loginIndex'].every((k) => dump.includes(k)), '전체 백업이 DB 전체를 담음 (' + dump.join(',') + ')');
  ok(/백업/.test(await t2.textContent('#ops-notice')), '백업 기록이 없으면 학생 탭 위에 백업 알림');
  ok((await t2.evaluate(async () => { try { await DB.changeTeacherPassword('tpw1234', 'newpw99'); return true; } catch (e) { return e.code; } })) === true, '선생님 비번 변경');
  const t3 = await page(); await t3.goto(BASE + '/index.html'); await t3.waitForTimeout(1500);
  ok((await t3.evaluate(() => DB.teacherLogin('tpw1234'))) === false, '옛 선생님 비번 거부');
  ok((await t3.evaluate(() => DB.teacherLogin('newpw99'))) === true, '새 선생님 비번 로그인');
}

// 학생 계정을 만든 뒤 엄격 규칙으로 바꿔 둔 상태에서 vocab 화면을 연다
async function studentVocab(seed) {
  await reset(seed);
  const p = await page();
  await studentLogin(p, '가나다', 'abcd');
  await setRules(STRICT);
  return p;
}

async function bookmarkSuite() {
  console.log('\n## 북마크·폴더');
  const wk = (w) => Buffer.from(w).toString('base64').replace(/=/g, '');
  const p = await studentVocab({
    settings: { appName: 'T' },
    students: { stu_1: { id: 'stu_1', name: '가나다', password: 'abcd' } },
    bookmarks: { stu_1: {
      Acquisition: { word: 'Acquisition', ko: '습득', addedAt: 1 },
      adapt: { word: 'adapt', ko: '적응', addedAt: 2 }, Adapt: { word: 'Adapt', ko: '적응', addedAt: 3 },
      abandon: { word: 'abandon', ko: '버리다', addedAt: 4 }, absorb: { word: 'absorb', ko: '흡수하다', addedAt: 5 },
    } },
    folders: { stu_1: {
      f1: { name: '3', words: { [wk('acquisition')]: { word: 'acquisition', ko: '습득' }, [wk('abandon')]: { word: 'abandon', ko: '버리다' }, [wk('absorb')]: { word: 'absorb', ko: '흡수하다' } } },
      f2: { name: '4', words: { [wk('abandon')]: { word: 'abandon', ko: '버리다' } } },
    } },
  });
  await p.goto(BASE + '/vocab.html?stu=stu_1&name=x'); await p.waitForTimeout(2000);
  await p.evaluate(() => { showView('folders'); return loadFolders(); }); await p.waitForTimeout(500);
  const bm = async () => Object.keys((await getJ('bookmarks/stu_1')) || {}).sort().join(',');
  const fo = async (f) => Object.values(((await getJ('folders/stu_1/' + f)) || {}).words || {}).map((x) => x.word).sort().join(',');
  ok((await p.evaluate(() => toggleBookmarkSmart('acquisition', '습득'))) === false, '대문자 키 북마크도 ☆로 해제됨');
  ok(!(await bm()).toLowerCase().includes('acquisition') && !(await fo('f1')).includes('acquisition'), '…전체 북마크와 폴더에서 함께 빠짐');
  await p.evaluate(() => toggleBookmarkSmart('adapt', '적응'));
  ok(!(await bm()).toLowerCase().includes('adapt'), '대소문자만 다른 중복 북마크도 모두 해제');
  await p.evaluate(() => toggleBookmarkSmart('abandon', '버리다'));
  ok(!(await fo('f1')).includes('abandon') && !(await fo('f2')).includes('abandon'), '해제하면 모든 폴더에서 빠짐');
  await p.evaluate(() => removeFromFolder('absorb', 'f1')); await p.waitForTimeout(500);
  ok((await bm()).includes('absorb') && !(await fo('f1')).includes('absorb'), '"폴더에서 빼기"는 그 폴더만, 전체 북마크는 유지');
  await p.evaluate(() => toggleBookmarkSmart('Abandon', '버리다'));
  ok((await bm()).split(',').includes('abandon'), '다시 추가하면 소문자 키로 저장');
  ok(!p._errs.length, '북마크 화면 오류 없음 ' + p._errs.join('|'));
}

async function stickerSuite() {
  console.log('\n## 선생님 메시지 읽음');
  await reset({
    settings: { appName: 'T' },
    students: { stu_1: { id: 'stu_1', name: '가나다', password: 'abcd' } },
    stickers: { stu_1: {
      sticker_1761000000001: { emoji: '👍', text: '잘했어요', sentAt: 1761000000001, read: false },
      sticker_1761000000002: { emoji: '🌟', text: '최고', sentAt: 1761000000002, read: false },
    } },
  });
  const p = await page();
  ok(await studentLogin(p, '가나다', 'abcd'), '학생 입장');
  ok(await p.isVisible('#sticker-popup'), '안 읽은 메시지 팝업');
  ok(/2개/.test(await p.textContent('#sticker-popup-more')), '팝업에 안 읽은 개수 표시');
  await setRules(STRICT);
  await p.click('#sticker-popup button'); await p.waitForTimeout(1500);
  const s = await getJ('stickers/stu_1');
  ok(Object.values(s).every((v) => v.read === true), '닫으면 안 읽은 메시지 전부 읽음 처리');
  const q = await page();
  ok(await studentLogin(q, '가나다', 'abcd') && !(await q.isVisible('#sticker-popup')), '다른 기기로 들어와도 다시 안 뜸');
}

async function chartSuite() {
  console.log('\n## 선생님 분석 차트');
  const core = fs.readFileSync(path.join(ROOT, 'data/words/core-essential.js'), 'utf8');
  const words = [...core.matchAll(/\[\s*'([^']+)'/g)].map((m) => m[1]);
  const t = await page();
  await t.goto(BASE + '/index.html'); await t.waitForTimeout(1000);
  const keys = await t.evaluate((ws) => ws.map((w) => DB._wordKey(w)), words);
  const cw = (n) => Object.fromEntries(keys.slice(0, n).map((k) => [k, 1]));
  const now = Date.now(), wk = 7 * 86400000;
  const res = (arr) => Object.fromEntries(arr.map(([ago, sc], i) => ['r' + i, { setId: 'core', score: sc, total: 20, date: new Date(now - ago * wk).toISOString() }]));
  await reset({
    settings: { appName: 'T', teacherPw: 'tpw1234' },
    students: {
      stu_1: { id: 'stu_1', name: '가나다', correctWords: cw(420) },
      stu_2: { id: 'stu_2', name: '라마바', correctWords: cw(80) },
      stu_3: { id: 'stu_3', name: '사아자' },
    },
    results: { stu_1: res([[0, 90], [1, 80], [3, 70], [5, 60]]), stu_2: res([[0, 50], [1, 40], [2, 65]]) },
    examRange: { setId: 'core', setName: '수능 핵심 필수', week: 2 },
  });
  if (process.env.PD_DIR) await t.context().route(/pretendard\/dist\/web\/static\/(.*)$/, (r) => r.fulfill({ path: path.join(process.env.PD_DIR, r.request().url().split('/static/')[1]) }));
  ok(await teacherToDashboard(t, 'tpw1234'), '선생님 화면');
  await t.evaluate(() => switchT('analysis')); await t.waitForTimeout(3500);
  const cells = await t.$$eval('.hm-cell', (e) => e.map((x) => x.className));
  ok(cells.length === 36, '진도 히트맵 학생 3 × 12주 = ' + cells.length);
  ok(/l5/.test(cells[0]) && /l5/.test(cells[1]) && !/l\d/.test(cells[35]), '맞힌 비율에 따라 칸 진하기 다름');
  await t.click('.hm-cell >> nth=0');
  ok(/가나다 · 1주차 · 맞힌 150\/150/.test(await t.textContent('#hm-detail')), '칸 누르면 학생·주차·개수 표시: ' + await t.textContent('#hm-detail'));
  ok((await t.$$('#trend-score .dot')).length === 5, '주간 평균 점수 점 5개(기록 있는 주)');
  ok((await t.$$('#trend-count .bar')).length === 5, '주간 퀴즈 수 막대 5개');
  if (process.env.SHOT_DIR) {
    for (const w of [390, 1280]) {
      await t.setViewportSize({ width: w, height: 900 }); await t.waitForTimeout(500);
      await (await t.$('#ts-progress')).screenshot({ path: path.join(process.env.SHOT_DIR, 'charts_' + w + '.png') });
    }
  }
  const tiny = await t.evaluate(() => { const out = []; for (const tab of ['students', 'analysis', 'exam', 'settings']) { switchT(tab);
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) { const e = n.parentElement; if (n.nodeValue.trim() && e && e.offsetParent && !e.closest('svg') && parseFloat(getComputedStyle(e).fontSize) < 11) out.push(n.nodeValue.trim().slice(0, 12)); } }
    switchT('analysis'); return out; });
  ok(!tiny.length, '선생님 화면 11px 미만 글자 없음 ' + tiny.slice(0, 5).join('|'));
  const route = await t.evaluate(() => {
    const wk = {}; for (let i = 1; i <= 12; i++) wk[i] = { words: [['w' + i, '뜻']] };
    const d = document.createElement('div'); d.innerHTML = Utils.routeHtml(wk, { cur: 3, exam: 3, correct: { [DB._wordKey('w1')]: 1 } });
    return [...d.querySelectorAll('li')].map((li) => li.className);
  });
  ok(route.length === 12 && route[0] === 'pass' && route[2] === 'cur exam' && route[1] === '', '노선도: 맞힌 주차 pass, 지금 주차 cur·시험 표시');
  ok(!t._errs.length, '분석 화면 오류 없음 ' + t._errs.join('|'));
}

async function swSuite() {
  console.log('\n## 서비스 워커 (재방문·끊김)');
  const p = await page();
  await p.context().addInitScript(() => { window.__SW_TEST = true; });
  await p.goto(BASE + '/index.html'); await p.waitForTimeout(2500);
  await p.reload(); await p.waitForTimeout(2000);
  ok(await p.evaluate(() => !!navigator.serviceWorker.controller), '서비스 워커가 화면을 맡음');
  const cached = await p.evaluate(async () => (await caches.keys()).length && (await (await caches.open((await caches.keys())[0])).keys()).length);
  ok(cached >= 7, '앱 기본 파일 저장됨 (' + cached + '개)');
  const kept = await p.evaluate(async () => { await (await fetch('vendor/dict/enko.txt')).text(); await new Promise((r) => setTimeout(r, 500)); const n = (await caches.keys()).find((k) => /^et-vendor/.test(k)); return n ? (await (await caches.open(n)).keys()).map((r) => r.url.split('/').pop()).join() : ''; });
  ok(kept === 'enko.txt', '사진 읽기 파일은 따로 저장 (다음부터 안 받음) ' + kept);
  await p.context().setOffline(true);
  await p.reload().catch(() => {}); await p.waitForTimeout(2500);
  ok(await p.isVisible('#stu-input'), '인터넷이 끊겨도 첫 화면이 뜸');
  await p.context().setOffline(false);
  ok(!p._errs.filter((e) => !/fetch|network|offline/i.test(e)).length, '오류 없음 ' + p._errs.join('|'));
}

async function srsSuite() {
  console.log('\n## N회독 노선 (간격 반복)');
  // 1) 계산 규칙
  const p0 = await page();
  await p0.goto(BASE + '/index.html'); await p0.waitForTimeout(1200);
  const unit = await p0.evaluate(() => {
    const W = []; for (let i = 0; i < 60; i++) W.push(['w' + i, '뜻' + i, 'Day ' + (i < 30 ? 1 : 2)]);
    const t = 1000, k = (w) => DB._wordKey(w);
    const r = {};
    r.fresh = SRS.plan(W, {}, null, t).fresh.length;                                  // 처음: 새 단어 30
    const srs = {}; srs[k('w0')] = { s: 2, d: t };                                     // 오늘 복습 1개
    const p = SRS.plan(W, srs, null, t); r.locked = p.fresh.length; r.due = p.dueTotal; // 복습 남으면 새 단어 잠금
    r.after = SRS.plan(W, {}, { day: t, newDone: 30 }, t).fresh.length;              // 하루 30개 다 했으면 0
    const up = SRS.next({ s: 2, d: t }, true, t, { key: 'w0' });                      // 예전 2단계 → 맞히면 간격↑
    r.up = up.d - t > 3 && up.S > 3 && up.L === t && up.n >= 1;
    const dn = SRS.next({ s: 4, d: t }, false, t, { key: 'w0' });                     // 틀리면 1단계, 내일
    r.down = dn.s === 1 && dn.d === t + 1 && dn.f === 1;
    const hard = SRS.next({ s: 3, d: t }, SRS.grade(true, 9000), t, { key: 'w0' }), good = SRS.next({ s: 3, d: t }, SRS.grade(true, 2000), t, { key: 'w0' });
    r.hard = good.d > hard.d;                                                          // 8초 넘게 걸린 정답은 간격이 덜 늘어남
    const g6 = SRS.upgrade({ s: 6, d: t + 3650 }, 'w0', t); r.grad = g6.d - t >= 30 && g6.d - t < 60;  // 예전 졸업 → 30~59일 뒤 다시
    const fc = SRS.forecast(W.slice(0, 2), { [k('w0')]: { s: 3, d: t + 1 } }, t + 3, t); r.fc = fc.total === 2 && fc.expected === 1;
    const seed = SRS.seedFromCorrect(W, { [k('w1')]: 1, [k('w2')]: 1 }, t);
    r.seed = Object.values(seed).map((e) => e.s + ':' + (e.d - t)).join(',');
    return r;
  });
  ok(unit.fresh === 30, '처음엔 새 단어 30개');
  ok(unit.due === 1 && unit.locked === 0, '복습이 남아 있으면 새 단어 잠김');
  ok(unit.after === 0, '하루 새 단어 30개를 다 하면 더 안 나옴');
  ok(unit.up && unit.down && unit.grad, 'FSRS: 맞히면 간격↑, 틀리면 1단계·내일, 예전 졸업 기록은 30~59일 뒤로');
  ok(unit.hard, '느린 정답(8초 넘게)은 보통 정답보다 간격이 짧음');
  ok(unit.fc, '시험일 예상 기억 계산');
  ok(unit.seed === '2:1,2:2', '기존 학생: 맞힌 단어는 2단계로 시작, 복습일을 나눔');

  // 2) 실제 화면: 기존 학생(맞힌 단어 있음) → 홈 카드 → 복습 화면에서 새 단어 학습 → DB 저장
  const core = fs.readFileSync(path.join(ROOT, 'data/words/core-essential.js'), 'utf8');
  const words = [...core.matchAll(/\[\s*'([^']+)'/g)].map((m) => m[1]);
  const keys = await p0.evaluate((ws) => ws.map((w) => DB._wordKey(w)), words.slice(0, 5));
  await reset({ settings: { appName: 'T' }, students: { stu_1: { id: 'stu_1', name: '가나다', password: 'abcd',
    correctWords: Object.fromEntries(keys.map((k) => [k, 1])) } } });
  const p = await page();
  ok(await studentLogin(p, '가나다', 'abcd'), '학생 입장');
  await setRules(STRICT);
  await p.waitForTimeout(1500);
  ok(await p.isVisible('#srs-card') && /새 단어 30개/.test(await p.textContent('#srs-title')), '홈 첫 카드: 오늘의 새 단어 30개 (' + await p.textContent('#srs-title') + ')');
  ok((await p.$$('#srs-route .route li')).length === 12, '홈 노선도 12주');
  const home = await p.evaluate(() => {
    const vis = (el) => !!el && el.offsetParent !== null && getComputedStyle(el).display !== 'none';
    return { goes: [...document.querySelectorAll('#view-main .th-go')].filter(vis).map((b) => b.id), top: vis(document.getElementById('home-top')),
      hero: vis(document.querySelector('.hero')), greet: vis(document.getElementById('greeting')), bm: vis(document.getElementById('today-hero')),
      dday: document.getElementById('ht-dday').textContent, srsY: document.getElementById('srs-card').getBoundingClientRect().top };
  });
  ok(home.goes.join() === 'srs-go' && home.top && !home.hero && !home.greet && home.bm, '홈: 초록 버튼은 노선 카드 하나, 맨 위 한 줄, 제목·인사 숨김, 북마크 복습은 한 줄 ' + JSON.stringify(home));
  // D-day: 저장한 수능일이 로그인 전 처음 쓰는 기기(표시 없음)·로그인 직후·자동 로그인·로그아웃 뒤 첫 화면에 맞게 나오는지
  {
    const d = new Date(); d.setDate(d.getDate() + 50); const z = (n) => String(n).padStart(2, '0');
    await rest('settings', { owner: true, method: 'PATCH', body: JSON.stringify({ suneungDate: `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}` }) });
    const q = await page(); await q.goto(BASE + '/index.html'); await q.waitForTimeout(2000);
    ok((await q.textContent('#dday-count')) === '', '처음 쓰는 기기 로그인 전: 수능 완료로 안 나옴 (' + await q.textContent('#dday-count') + ')');
    await studentLogin(q, '가나다', 'abcd'); // 이 학생은 위에서 이미 입장해 비밀번호 한 번만 물음
    ok((await q.textContent('#ht-dday')) === 'D-50', '로그인 직후 D-day (' + await q.textContent('#ht-dday') + ')');
    await q.evaluate(() => sessionStorage.clear()); await q.reload(); await q.waitForTimeout(4000);
    ok((await q.textContent('#ht-dday')) === 'D-50', '자동 로그인 D-day (' + await q.textContent('#ht-dday') + ')');
    await q.evaluate(async () => { sessionStorage.clear(); await new Promise((r) => { const x = indexedDB.deleteDatabase('firebaseLocalStorageDb'); x.onsuccess = x.onerror = x.onblocked = r; }); });
    await q.goto('about:blank'); await q.goto(BASE + '/index.html'); await q.waitForTimeout(2500);
    ok(await q.isVisible('#view-login') && (await q.textContent('#dday-count')) === 'D-50', '로그아웃 뒤 첫 화면 D-day (' + await q.textContent('#dday-count') + ')');
    await q.context().close();
  }
  ok(home.srsY < 260, '오늘 할 일 카드가 첫 화면 위쪽 (' + Math.round(home.srsY) + 'px)');
  await p.click('#srs-go'); await p.waitForURL(/review\.html/); await p.waitForTimeout(3000);
  const st0 = await getJ('students/stu_1');
  ok(st0.srsInit === true && Object.keys(st0.srs || {}).length === 5 && Object.values(st0.srs).every((e) => e.s === 2), '처음 들어오면 맞힌 단어 5개가 2단계로 저장');
  // 새 단어 10개 보기 → 10문제 (정답 고르기)
  for (let i = 0; i < 10; i++) { await p.click('#rv-card .btn-gold'); await p.waitForTimeout(80); }
  for (let i = 0; i < 10; i++) {
    await p.evaluate(() => { const w = document.querySelector('.rv-word').textContent; const m = WM_CORE.find((x) => x[0] === w)[1];
      [...document.querySelectorAll('.rv-opt')].find((b) => b.dataset.v === m).click(); });
    await p.waitForTimeout(150); await p.evaluate(() => { const n = document.getElementById('rv-next'); if (n) n.click(); }); await p.waitForTimeout(100);
  }
  await p.waitForTimeout(1200);
  const st1 = await getJ('students/stu_1');
  const ones = Object.values(st1.srs).filter((e) => e.s === 1).length;
  ok(ones === 10 && st1.srsDay && st1.srsDay.newDone === 10, '새 단어 10개 맞힘 → 1단계·내일 복습으로 저장, 오늘 10개 진행 (' + ones + ')');
  ok(Object.values(st1.srs).filter((e) => e.s === 1).every((e) => typeof e.S === 'number' && typeof e.D === 'number' && e.n === 1), '새 단어에 기억 상태(S·D·L·n) 저장');
  // 오늘 복습 1개가 생기면 새 단어 대신 복습부터
  const k0 = Object.keys(st1.srs).find((k) => st1.srs[k].s === 2);
  const todayN = await p.evaluate(() => SRS.today());
  await rest(`students/stu_1/srs/${encodeURIComponent(k0)}`, { owner: true, method: 'PUT', body: JSON.stringify({ s: 2, d: todayN }) });
  await p.reload(); await p.waitForTimeout(3000);
  ok(/복습/.test(await p.textContent('#rv-step')) && (await p.textContent('#rv-count')) === '0 / 1', '복습이 있으면 복습부터 (새 단어 잠김)');
  await p.evaluate(() => { const w = document.querySelector('.rv-word').textContent; const m = WM_CORE.find((x) => x[0] === w)[1];
    [...document.querySelectorAll('.rv-opt')].find((b) => b.dataset.v !== m).click(); });
  await p.waitForTimeout(800);
  const e0 = (await getJ('students/stu_1/srs'))[k0];
  ok(e0.s === 1 && e0.d === todayN + 1 && e0.f === 1 && e0.L === todayN, '복습에서 틀리면 1단계·내일 다시 (예전 기록도 변환해 저장)');
  ok(!p._errs.length, '복습 화면 오류 없음 ' + p._errs.join('|'));

  // 3) 선생님: 학생 목록 배지·성장 리포트·주간 리포트에 시험일 예상 기억
  const iso = (n) => new Date(Date.UTC(1970, 0, 1) + n * 86400000).toISOString().slice(0, 10);
  await rest('settings', { owner: true, method: 'PATCH', body: JSON.stringify({ teacherPw: 'tpw1234', suneungDate: iso(todayN + 200), examSchedule: { date: iso(todayN + 3), desc: '1주차' } }) });
  await rest('examRange', { owner: true, method: 'PUT', body: JSON.stringify({ setId: 'core', setName: '수능 핵심 필수', week: 1 }) });
  const t = await page();
  await setRules(OPEN); // 선생님 첫 로그인(계정 자동 생성)은 열린 규칙에서, 그다음 다시 엄격 규칙
  ok(await teacherToDashboard(t, 'tpw1234'), '선생님 화면');
  await setRules(STRICT);
  await t.waitForTimeout(2000);
  const badge = await t.evaluate(() => (document.getElementById('srs-badge-stu_1') || {}).textContent || '');
  ok(/숙달/.test(badge) && /시험일 기억 \d+%/.test(badge), '학생 목록 배지에 시험일 기억 (' + badge + ')');
  const rep = await t.evaluate(async () => {
    let html = ''; const o = window.open; window.open = () => ({ document: { write: (h) => { html += h; }, close() {} } });
    selectedStuId = 'stu_1'; await generateGrowthReport(); window.open = o; return html;
  });
  ok(/시험일 예상 기억/.test(rep) && /범위 150개 중 약 \d+개 기억 예상/.test(rep) && /수능일 \(계획대로 하면\)/.test(rep) && /복습을 1주 쉬면/.test(rep), '성장 리포트에 시험일·수능일 예상 기억, 1주 쉬면');
  await t.evaluate(() => loadWeeklyReports()); await t.waitForTimeout(1500);
  ok(/기억 예상: 이번 시험 \d+%/.test(await t.textContent('#weekly-report-list')), '주간 리포트에 기억 예상 한 줄');
  ok(!t._errs.length, '선생님 화면 오류 없음 ' + t._errs.join('|'));
}

async function mailSuite() {
  console.log('\n## 시험지 메일 발송');
  await reset({ settings: { appName: 'T', teacherPw: 'tpw1234' }, students: { stu_1: { id: 'stu_1', name: '가나다' } },
    teacherConfig: { mailHook: { url: 'https://script.google.com/macros/s/TESTHOOK/exec', token: 'tok123' } } });
  const t = await page();
  let sent = null;
  await t.context().route(/script\.google\.com\/macros\/s\/TESTHOOK\/exec/, (r) => { sent = JSON.parse(r.request().postData()); r.fulfill({ status: 200, body: 'ok' }); });
  ok(await teacherToDashboard(t, 'tpw1234'), '선생님 화면');
  await setRules(STRICT);
  ok((await rest('teacherConfig'))[0] === 401, '로그인 안 한 사람은 메일 설정을 못 읽음');
  await t.evaluate(() => { switchT('exam'); const s = document.getElementById('exam-set-select'); s.value = 'core'; updateExamWeekOptions(); });
  await t.waitForTimeout(800);
  await t.evaluate(() => { document.getElementById('exam-week-select').value = '2'; mailExamPaper(); });
  for (let i = 0; i < 60 && !/보냈어요|못했어요/.test(await t.textContent('#exam-mail-msg')); i++) await t.waitForTimeout(500);
  const msg = await t.textContent('#exam-mail-msg');
  ok(/보냈어요/.test(msg), '메일로 보내기 → 완료 표시 (' + msg + ')');
  const pages = (sent && sent.files || []).map((f) => (Buffer.from(f.pdf, 'base64').toString('latin1').match(/\/Type \/Page\b/g) || []).length);
  ok(sent && sent.token === 'tok123' && /2주차/.test(sent.subject) && sent.files.length === 2, '메일 내용: 토큰·제목(2주차)·PDF 2개');
  ok(pages.length === 2 && pages.every((n) => n >= 2 && n % 2 === 0 && n <= 8), 'PDF 쪽수 정상 (시험지+정답지): ' + pages.join(','));
  if (process.env.SHOT_DIR && sent) sent.files.forEach((f, i) => fs.writeFileSync(path.join(process.env.SHOT_DIR, 'exam' + i + '.pdf'), Buffer.from(f.pdf, 'base64')));
  ok(!t._errs.length, '메일 발송 오류 없음 ' + t._errs.join('|'));
}

async function listeningSuite() {
  console.log('\n## 듣기 (문제 풀기·읽어주기·북마크)');
  await reset({ settings: { appName: 'T' }, students: { stu_1: { id: 'stu_1', name: '가나다', password: 'abcd' } } });
  const p = await page();
  ok(await studentLogin(p, '가나다', 'abcd'), '학생 입장');
  await setRules(STRICT);
  // 1번만 선택지·정답을 넣은 시험용 회차 (실제 파일은 건드리지 않음), 음원 없는 회차로 표시
  const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/listening/2026-suneung-meta.json'), 'utf8'));
  meta[0].choices = ['가', '나', '다', '라', '마']; meta[0].answer = 3; meta[0].explain = '해설 문장'; meta[0].topic = '수면 앱 홍보';
  delete meta[1].choices; delete meta[1].answer; // 선택지 없는 문항 경로도 검사
  await p.route(/data\/listening\/2026-suneung-meta\.json/, (r) => r.fulfill({ body: JSON.stringify(meta), contentType: 'application/json' }));
  // 읽어주기: 브라우저 음성 대신 기록용 가짜 (말한 문장·목소리 높낮이 기록)
  await p.addInitScript(() => {
    window.__spoken = [];
    const fake = { speaking: false, getVoices: () => [], cancel() {}, speak(u) { window.__spoken.push({ t: u.text, pitch: u.pitch }); setTimeout(() => u.onend && u.onend(), 5); } };
    Object.defineProperty(window, 'speechSynthesis', { value: fake, configurable: true });
    window.SpeechSynthesisUtterance = function (t) { this.text = t; };
  });
  await p.goto(BASE + '/listening.html?stu=stu_1&name=' + encodeURIComponent('가나다')); await p.waitForTimeout(2000);
  await p.evaluate(() => { const c = LISTENING_CATALOG.find((x) => x.id === '2026-suneung'); c.noAudio = true; selectSet(c.id); }); await p.waitForTimeout(1500);
  ok(/수면 앱 홍보/.test(await p.textContent('#q-list .q-list-item')), '문항 목록에 소재 표시');
  await p.evaluate(() => openQuestion(0)); await p.waitForTimeout(500);
  ok(await p.isVisible('#q-solve') && (await p.$$('#q-choices .lq-choice')).length === 5, '선택지 5개 표시');
  ok(await p.isVisible('#script-lock') && !(await p.isVisible('#script-text')), '답 고르기 전엔 대본 잠김');
  // 읽어주기 재생
  await p.evaluate(() => togglePlay()); await p.waitForFunction(() => !ttsPlaying, null, { timeout: 15000 }).catch(() => {});
  const spoken = await p.evaluate(() => window.__spoken.length);
  const nSent = await p.evaluate(() => lqSents.length);
  ok(spoken === nSent && nSent > 3, '음원 없는 회차: 대본 전체를 읽어줌 (' + spoken + '/' + nSent + '문장)');
  ok((await p.textContent('#play-btn')).trim() === '▶', '다 읽으면 재생 버튼 원래대로');
  // 오답 고르기 → 결과·대본 공개·저장
  await p.click('#q-choices .lq-choice[data-i="1"]'); await p.waitForTimeout(1500);
  ok(/정답은 ③번/.test(await p.textContent('#q-result')) && /해설 문장/.test(await p.textContent('#q-result')), '오답이면 정답 번호와 해설 표시');
  ok(await p.isVisible('#script-text') && !(await p.isVisible('#script-lock')), '답을 고르면 대본 열림');
  const saved = (await getJ('listening/stu_1/2026-suneung')) || {};
  ok(saved[1] && saved[1].c === 0 && saved[1].p === 1, '풀이 결과 저장 (틀림·고른 번호)');
  // 다시 열면 푼 상태 유지
  await p.evaluate(() => { backToSet(); openQuestion(0); }); await p.waitForTimeout(500);
  ok(await p.evaluate(() => [...document.querySelectorAll('#q-choices .lq-choice')].every((b) => b.disabled)) && await p.isVisible('#q-result'), '다시 열어도 푼 결과 유지');
  // 선택지 없는 문항: 대본은 가려진 채 시작
  await p.evaluate(() => openQuestion(1)); await p.waitForTimeout(400);
  ok(!(await p.isVisible('#q-solve')) && await p.evaluate(() => scriptVisible === false), '선택지 없는 문항은 대본을 가린 채 시작');
  // 북마크: 로그인 규칙 아래에서 저장·해제
  await p.evaluate(() => { scriptVisible || toggleScript(); }); await p.waitForTimeout(200);
  const kw = await p.$('#script-text .keyword');
  const kwWord = (await kw.textContent()).trim();
  await kw.dispatchEvent('click'); await p.waitForTimeout(300);
  await p.dispatchEvent('#bm-toggle-btn', 'click'); await p.waitForTimeout(1500);
  const bm1 = (await getJ('bookmarks/stu_1')) || {};
  ok(Object.values(bm1).some((e) => String(e.word).toLowerCase() === kwWord.toLowerCase()), '듣기 단어 북마크 저장 (' + kwWord + ')');
  await kw.dispatchEvent('click'); await p.waitForTimeout(300);
  ok(/해제/.test(await p.textContent('#bm-toggle-btn')), '저장된 단어는 해제 버튼으로 표시');
  await p.dispatchEvent('#bm-toggle-btn', 'click'); await p.waitForTimeout(1500);
  const bm2 = (await getJ('bookmarks/stu_1')) || {};
  ok(!Object.values(bm2).some((e) => String(e.word).toLowerCase() === kwWord.toLowerCase()), '듣기 단어 북마크 해제');
  ok(!p._errs.length, '듣기 화면 오류 없음 ' + p._errs.join('|'));
}

async function vocabListenSuite() {
  console.log('\n## 단어·뜻 듣기 (회차·북마크 폴더)');
  const wk = (w) => Buffer.from(w).toString('base64').replace(/=/g, '');
  const p = await studentVocab({
    settings: { appName: 'T' },
    students: { stu_1: { id: 'stu_1', name: '가나다', password: 'abcd' } },
    folders: { stu_1: { f1: { name: '틀린것', words: { [wk('abandon')]: { word: 'abandon', ko: '버리다' }, [wk('absorb')]: { word: 'absorb', ko: '~을 흡수하다/받아들이다' } } } } },
  });
  // 브라우저 음성 대신 기록용 가짜 (말한 문장·언어 기록)
  await p.addInitScript(() => {
    window.__spoken = [];
    const fake = { speaking: false, getVoices: () => [], cancel() { window.__cancels = (window.__cancels || 0) + 1; }, speak(u) { window.__spoken.push({ t: u.text, l: u.lang }); setTimeout(() => u.onend && u.onend(), 5); } };
    Object.defineProperty(window, 'speechSynthesis', { value: fake, configurable: true });
    window.SpeechSynthesisUtterance = function (t) { this.text = t; };
  });
  await p.goto(BASE + '/vocab.html?stu=stu_1&name=x'); await p.waitForTimeout(2000);
  // 단어장 회차(주차)에서 듣기 모드
  ok(await p.evaluate(() => !!document.querySelector('.mode-sel-btn[data-mode="listen"]')), '학습 모드에 "단어·뜻 듣기" 버튼');
  await p.evaluate(() => { localStorage.removeItem('et-listen-opts'); window._selectedWords = [['alpha', '첫째'], ['beta', '둘째'], ['gamma', '셋째']]; pickMode('listen'); });
  ok(/듣기 시작/.test(await p.textContent('#btn-start-quiz')), '시작 버튼이 "듣기 시작"');
  await p.evaluate(() => document.getElementById('btn-start-quiz').click());
  await p.waitForFunction(() => !listen.playing, null, { timeout: 20000 }).catch(() => {});
  const s1 = await p.evaluate(() => window.__spoken.map((x) => x.l.slice(0, 2) + ':' + x.t).join('|'));
  ok(s1 === 'en:alpha|ko:첫째|en:beta|ko:둘째|en:gamma|ko:셋째', '회차 단어를 영어→뜻 순서로 끝까지 읽음 (' + s1 + ')');
  ok(/끝까지/.test(await p.textContent('#lv-state')) && (await p.textContent('#lv-prog')).trim() === '3 / 3', '다 들으면 끝 표시');
  // 영어 두 번 + 다시 재생
  await p.evaluate(() => { window.__spoken = []; listenOpt('twice'); listen.idx = 0; listenPlay(); });
  await p.waitForFunction(() => !listen.playing, null, { timeout: 20000 }).catch(() => {});
  ok(await p.evaluate(() => window.__spoken.slice(0, 3).map((x) => x.t).join('|')) === 'alpha|alpha|첫째', '"영어 두 번" 켜면 단어를 두 번 읽음');
  ok(await p.evaluate(() => JSON.parse(localStorage.getItem('et-listen-opts')).twice === true), '설정이 다음에도 유지');
  await p.evaluate(() => listenOpt('twice'));
  // 일시정지·뒤로가기
  await p.evaluate(() => { listen.idx = 0; listenPlay(); listenPause(); });
  ok(await p.evaluate(() => !listen.playing && document.getElementById('lv-play').textContent === '▶'), '일시정지하면 멈춤');
  await p.evaluate(() => { listenPlay(); goBack(); });
  ok(await p.evaluate(() => !listen.playing && document.getElementById('view-set').style.display !== 'none'), '뒤로 가면 소리 멈추고 범위 화면으로');
  // 북마크 폴더에서 듣기 (뜻 기호 정리)
  await p.evaluate(() => { showView('folders'); return loadFolders(); }); await p.waitForTimeout(500);
  await p.evaluate(() => openFolder('f1')); await p.waitForTimeout(800);
  ok(await p.isVisible('#folder-study-btns') && /단어·뜻 듣기/.test(await p.textContent('#folder-study-btns')), '폴더 화면에 듣기 버튼');
  await p.evaluate(() => { window.__spoken = []; startFolderMode('listen'); });
  await p.waitForFunction(() => !listen.playing, null, { timeout: 20000 }).catch(() => {});
  const s2 = await p.evaluate(() => window.__spoken.map((x) => x.t));
  ok(s2.length === 4 && s2.includes('abandon') && s2.includes('을 흡수하다, 받아들이다'), '폴더 단어를 읽고 뜻의 ~·/ 기호는 정리 (' + s2.join('|') + ')');
  await p.evaluate(() => goBack());
  ok(await p.evaluate(() => document.getElementById('view-folder-detail').style.display !== 'none'), '폴더에서 시작했으면 뒤로 가면 폴더로');
  ok(!p._errs.length, '듣기 모드 오류 없음 ' + p._errs.join('|'));
}

async function audioLockSuite() {
  console.log('\n## 듣기 음원 잠금 (앱 쪽)');
  await reset({ settings: { appName: 'T' }, students: { stu_1: { id: 'stu_1', name: '가나다', password: 'abcd' } } });
  const p = await page();
  ok(await studentLogin(p, '가나다', 'abcd'), '학생 입장');
  await setRules(STRICT);
  let signAuth = '';
  await p.route(/^https:\/\/lock\.test\/sign/, (r) => { signAuth = r.request().headers()['authorization'] || ''; r.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ base: 'https://lock.test/a/2026-suneung/', query: 'e=9999999999&s=SIG', expires: 9999999999 }) }); });
  await p.route(/^https:\/\/lock\.test\/a\//, (r) => r.fulfill({ status: 404, body: '' }));
  await p.goto(BASE + '/listening.html?stu=stu_1&name=' + encodeURIComponent('가나다')); await p.waitForTimeout(2000);
  await p.evaluate(() => { AUDIO_API = 'https://lock.test'; const c = LISTENING_CATALOG.find((x) => x.id === '2026-suneung'); c.noAudio = false; selectSet(c.id); }); await p.waitForTimeout(1500);
  await p.evaluate(() => openQuestion(0)); await p.waitForTimeout(1500);
  ok(/^Bearer \S{20,}/.test(signAuth), '로그인 토큰을 보내 링크를 받음');
  ok(await p.evaluate(() => audio.src) === 'https://lock.test/a/2026-suneung/01.mp3?e=9999999999&s=SIG', '서명된 링크로 음원 연결');
  ok(await p.evaluate(() => ttsMode === false), '로그인 학생은 실제 음원 모드');
  // 로그인 안 한 손님은 읽어주기로
  const g = await page();
  await g.goto(BASE + '/listening.html?stu=guest&name=g'); await g.waitForTimeout(2000);
  await g.evaluate(() => { AUDIO_API = 'https://lock.test'; const c = LISTENING_CATALOG.find((x) => x.id === '2026-suneung'); c.noAudio = false; selectSet(c.id); }); await g.waitForTimeout(1500);
  await g.evaluate(() => openQuestion(0)); await g.waitForTimeout(1500);
  ok(await g.evaluate(() => ttsMode === true && !audio.getAttribute('src')), '손님은 음원 대신 읽어주기');
  ok(!p._errs.length && !g._errs.length, '잠금 연결 오류 없음 ' + p._errs.concat(g._errs).join('|'));
}

// 듣기 문항·대본은 서버에서만 (단어 잠금 서버 /data, 가짜로 연결: 토큰 없으면 401)
async function listeningServerSuite() {
  console.log('\n## 듣기 자료 서버 (로그인한 학생만)');
  await reset({ settings: { appName: 'T' }, students: { stu_1: { id: 'stu_1', name: '가나다', password: 'abcd' } } });
  const meta = fs.readFileSync(path.join(ROOT, 'data/listening/2026-suneung-meta.json'), 'utf8');
  const H = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' };
  const asked = [];
  const connect = async (p) => {
    p._files = [];
    p.on('request', (r) => { if (/data\/listening\//.test(r.url())) p._files.push(r.url()); });
    p.on('dialog', (d) => { p._alert = d.message(); });
    await p.context().addInitScript(() => { window.WORDS_API_OVERRIDE = 'https://words.test'; });
    await p.route(/^https:\/\/words\.test\//, (r) => {
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: H });
      const u = new URL(r.request().url());
      const auth = r.request().headers()['authorization'] || '';
      if (u.searchParams.get('name') !== 'listen-2026-suneung') return r.fulfill({ status: 404, headers: H, contentType: 'application/json', body: '{"error":"no data"}' });
      asked.push(auth);
      if (!auth) return r.fulfill({ status: 401, headers: H, contentType: 'application/json', body: '{"error":"login"}' });
      r.fulfill({ headers: H, contentType: 'application/json', body: meta });
    });
  };
  const p = await page(); await connect(p);
  ok(await studentLogin(p, '가나다', 'abcd'), '학생 입장');
  await setRules(STRICT);
  await p.goto(BASE + '/listening.html?stu=stu_1&name=' + encodeURIComponent('가나다')); await p.waitForTimeout(2000);
  await p.evaluate(() => selectSet('2026-suneung')); await p.waitForTimeout(1500);
  ok(/^Bearer \S{20,}/.test(asked[asked.length - 1] || ''), '로그인 토큰을 보내 듣기 자료를 받음');
  ok((await p.$$('#q-list .q-list-item')).length === JSON.parse(meta).length, '로그인 학생은 전 문항 표시');
  ok(!p._files.length, '사이트의 듣기 파일은 부르지 않음');
  const g = await page(); await connect(g);
  await g.goto(BASE + '/listening.html?stu=guest&name=g'); await g.waitForTimeout(2000);
  await g.evaluate(() => selectSet('2026-suneung')); await g.waitForTimeout(1500);
  ok(/로그인한 학생만/.test(g._alert || '') && !(await g.$$('#q-list .q-list-item')).length, '손님은 문항 없이 로그인 안내');
  ok(!p._errs.length && !g._errs.length, '듣기 서버 연결 오류 없음 ' + p._errs.concat(g._errs).join('|'));
}

// 잠긴 주차 화면: 카드마다 해금 조건 + 누르면 진행 상황 팝업 (단어 잠금 서버는 가짜로 연결)
async function lockedWeeksSuite() {
  console.log('\n## 잠긴 주차 화면 (단어 잠금)');
  await reset({ settings: { appName: 'T' }, students: { stu_1: { id: 'stu_1', name: '가나다', password: 'abcd' } } });
  const H = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
  const words = []; for (let wk = 1; wk <= 2; wk++) for (let i = 0; i < 150; i++) words.push(['w' + wk + '_' + i, '뜻' + wk + '_' + i, 'Day ' + wk]);
  const ST = { set: 'core', week: 2, weeks: 12, stage: 'cum', pending: 0, fullN: 150, maxWrong: 5, cumPass: 45, cumN: 50, secPerQ: 9, fails: 0, wait: null,
    fullLast: { correct: 148, total: 150, passed: true }, cumLast: { correct: 41, total: 50, passed: false } };
  const OPEN = []; for (let i = 0; i < 120; i++) OPEN.push(['open' + i, '열림' + i, 'Day ' + String(1 + Math.floor(i / 60)).padStart(2, '0')]);
  const DATA = { mnemonics: { open0: '오픈 연상' }, examples: { open0: { en: 'Open zero.', ko: '열림 영.' } }, 'examples-extra': { open1: { en: 'Open one.', ko: '열림 일.' } },
    'ebs-examples-intro': {}, 'ebs-examples-basic': {}, 'confuse-pairs': [['affect', '영향', 'effect', '효과', '']] };
  // 워드마스터 등 다른 단어장도 같은 잠금: 학생·단어장마다 진도 따로 (여기선 1주차 = Day 01만 열림, 전체 30주)
  const ST_WM = { set: 'wm-basic', week: 1, weeks: 30, stage: 'full', pending: 0, fullN: 40, maxWrong: 2, cumPass: 45, cumN: 50, secPerQ: 9, fails: 0, wait: null, fullLast: null, cumLast: null };
  const dataAuth = [];
  const mock = async (p, guest) => {
    await p.context().addInitScript(() => { window.WORDS_API_OVERRIDE = 'https://words.test'; });
    await p.route(/^https:\/\/words\.test\//, (r) => {
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: H });
      const u = new URL(r.request().url());
      // 진짜 서버처럼: 로그인 토큰이 없으면 401
      if (guest || !/^Bearer \S{20,}/.test(r.request().headers()['authorization'] || '')) return r.fulfill({ status: 401, contentType: 'application/json', headers: H, body: '{"error":"login"}' });
      if (u.pathname === '/words' && u.searchParams.get('set') !== 'core') return r.fulfill({ contentType: 'application/json', headers: H, body: JSON.stringify({ set: u.searchParams.get('set'), upTo: 1, weeks: 30, words: OPEN.filter((w) => w[2] === 'Day 01') }) });
      if (u.pathname === '/words') return r.fulfill({ contentType: 'application/json', headers: H, body: JSON.stringify({ set: 'core', upTo: 2, weeks: 12, words }) });
      if (u.pathname === '/data') { dataAuth.push(!!r.request().headers()['authorization']); return r.fulfill({ contentType: 'application/json', headers: H, body: JSON.stringify(DATA[u.searchParams.get('name')] || {}) }); }
      if (u.pathname === '/progress') return r.fulfill({ contentType: 'application/json', headers: H, body: JSON.stringify({ sets: [{ set: 'wm-basic', week: 1, weeks: 30, stage: 'full', pending: 0 }, { set: 'core', week: 2, weeks: 12, stage: 'cum', pending: 0 }] }) });
      if (u.pathname === '/state') return r.fulfill({ contentType: 'application/json', headers: H, body: JSON.stringify(u.searchParams.get('set') === 'core' ? ST : ST_WM) });
      return r.fulfill({ status: 404, headers: H, body: '{}' });
    });
  };
  const p = await page();
  await mock(p, false);
  ok(await studentLogin(p, '가나다', 'abcd'), '학생 입장');
  // 홈: 해금 시험 한 줄 + 내 단어장 진도 (시작한 단어장만, 단어장 목록 순서)
  await p.waitForTimeout(2500);
  const hm = await p.evaluate(() => ({ gate: document.getElementById('gate-card').style.display, gt: document.getElementById('gate-card').innerText.replace(/\s+/g, ' '),
    sp: [...document.querySelectorAll('#set-prog-list .sp-row')].map((b) => b.innerText.replace(/\s+/g, ' ').trim()) }));
  ok(hm.gate === 'block' && /3주차 해금 시험/.test(hm.gt) && /누적 복습만 남았어요/.test(hm.gt), '홈 해금 시험 한 줄 ' + hm.gt);
  ok(hm.sp.length === 2 && /수능 핵심 필수/.test(hm.sp[0]) && /2\/12주/.test(hm.sp[0]) && /누적 복습 차례/.test(hm.sp[0]) && /WM 고등 Basic/.test(hm.sp[1]) && /1\/30주/.test(hm.sp[1]) && /2주차 열기 시험/.test(hm.sp[1]), '홈 내 단어장 진도 ' + JSON.stringify(hm.sp));
  if (process.env.SHOT_DIR) for (const [tag, w, h] of [['phone', 390, 844], ['ipad', 820, 1180]]) {
    await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(400);
    await p.screenshot({ path: path.join(process.env.SHOT_DIR, 'home-' + tag + '.png'), fullPage: true });
  }
  await p.evaluate(() => document.querySelectorAll('#set-prog-list .sp-row')[1].click()); await p.waitForURL(/vocab\.html.*rec=wm-basic/); await p.waitForTimeout(500);
  await p.waitForSelector('#wk-1.sel', { timeout: 8000 }).catch(() => {});
  ok(/recWeek=1/.test(p.url()) && await p.isVisible('#week-grid #wk-1.sel'), '내 단어장 줄 누르면 그 단어장 주차 화면이 열리고 그 주차 선택');
  await p.goto(BASE + '/vocab.html?stu=stu_1&name=' + encodeURIComponent('가나다')); await p.waitForTimeout(1500);
  await p.evaluate(() => selectSet('core')); await p.waitForTimeout(1500);
  await p.click('#rb-week'); await p.waitForTimeout(500);
  const cards = await p.evaluate(() => ({
    open: [...document.querySelectorAll('#week-grid .week-card:not(.locked)')].map((c) => c.id),
    locked: [...document.querySelectorAll('#week-grid .week-card.locked')].map((c) => ({ id: c.id, next: c.classList.contains('next'), t: c.innerText.replace(/\s+/g, ' ').trim() })),
  }));
  ok(cards.open.join() === 'wk-1,wk-2', '열린 주차 1·2주차만 카드 ' + cards.open.join());
  ok(cards.locked.length === 2 && cards.locked[0].id === 'wk-lock-3' && cards.locked[1].id === 'wk-lock-rest', '잠긴 주차는 다음 한 장 + 나머지 한 줄 ' + JSON.stringify(cards.locked));
  ok(cards.locked[0].next && /2주차 통과하면 열려요/.test(cards.locked[0].t) && /해금 시험/.test(cards.locked[0].t) && /4~12주차 · 9개 잠김/.test(cards.locked[1].t), '다음 주차 조건 + 나머지 개수');
  // 한 줄 넓은 모드 칸(혼동 단어쌍·단어·뜻 듣기)은 아이콘 왼쪽 → 같은 높이, 위쪽 6칸보다 낮음
  await p.evaluate(() => selectRange('all')); await p.waitForTimeout(400);
  const mh = await p.evaluate(() => Object.fromEntries([...document.querySelectorAll('.mode-sel-btn')].map((b) => [b.dataset.mode, Math.round(b.getBoundingClientRect().height)])));
  ok(mh.listen === mh.confuse && mh.listen < mh.flash, '단어·뜻 듣기 칸이 혼동 단어쌍처럼 한 줄 높이 ' + JSON.stringify(mh));
  await p.click('#rb-week'); await p.waitForTimeout(400);
  await p.click('#wk-lock-3'); await p.waitForTimeout(600);
  let sh = await p.evaluate(() => ({ open: document.getElementById('lk-sheet').classList.contains('open'), t: document.getElementById('lk-sheet').innerText }));
  ok(sh.open && /3주차는 잠겨 있어요/.test(sh.t) && /2주차 시험을 통과하면 열려요/.test(sh.t), '잠긴 주차 누르면 팝업');
  ok(/2주차 150단어 뜻 고르기/.test(sh.t) && /통과/.test(sh.t) && /누적 복습 50문항 중 45개/.test(sh.t) && /최근 41\/50/.test(sh.t), '팝업에 주간 시험 통과·누적복습 점수');
  ok(/해금 시험 보기/.test(sh.t) && !/w\d_\d|뜻\d_\d/.test(sh.t), '팝업에 해금 시험 버튼, 단어 목록 없음');
  await p.evaluate(() => closeLockSheet());
  await p.click('#wk-lock-rest'); await p.waitForTimeout(600);
  sh = await p.evaluate(() => document.getElementById('lk-sheet').innerText);
  ok(/먼저 3주차를 열어야 해요/.test(sh) && /3주차 열러 가기/.test(sh), '더 뒤 주차는 차례대로 열린다고 안내');
  await p.evaluate(() => [...document.querySelectorAll('#lk-sheet .lk-go')].pop().click()); await p.waitForTimeout(800);
  ok(/gate\.html\?stu=stu_1/.test(p.url()) && /set=core/.test(p.url()), '팝업 버튼으로 해금 시험 화면 이동 (단어장 함께)');
  // 나머지 단어장·예문·연상법·혼동 단어쌍도 서버에서 (로그인 토큰을 보냄)
  await p.goto(BASE + '/vocab.html?stu=stu_1&name=' + encodeURIComponent('가나다')); await p.waitForTimeout(1500);
  await p.evaluate(() => selectSet('wm-basic')); await p.waitForTimeout(1500);
  await p.click('#rb-week'); await p.waitForTimeout(500);
  const wm = await p.evaluate(() => ({ n: allWords.length, open: [...document.querySelectorAll('#week-grid .week-card:not(.locked)')].map((c) => c.id),
    locked: [...document.querySelectorAll('#week-grid .week-card.locked')].map((c) => ({ id: c.id, next: c.classList.contains('next'), t: c.innerText.replace(/\s+/g, ' ') })) }));
  ok(wm.n === 60 && wm.open.join() === 'wk-1', '워드마스터도 열린 1주차(Day 1)만 ' + wm.n + '개 ' + wm.open.join());
  ok(wm.locked.length === 2 && wm.locked[0].id === 'wk-lock-2' && wm.locked[0].next && wm.locked[1].id === 'wk-lock-rest' && /1주차 통과하면 열려요/.test(wm.locked[0].t) && /3~30주차 · 28개 잠김/.test(wm.locked[1].t), '워드마스터 잠긴 주차: 2주차 한 장 + 3~30 한 줄 ' + JSON.stringify(wm.locked));
  if (process.env.SHOT_DIR) for (const [tag, w, h] of [['phone', 390, 844], ['ipad', 820, 1180]]) {
    await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(400);
    await p.screenshot({ path: path.join(process.env.SHOT_DIR, 'weeks-locked-' + tag + '.png'), fullPage: true });
  }
  await p.click('#wk-lock-2'); await p.waitForTimeout(600);
  sh = await p.evaluate(() => document.getElementById('lk-sheet').innerText);
  ok(/1주차 40단어 뜻 고르기/.test(sh) && /2개까지 틀려도 통과/.test(sh) && !/누적 복습/.test(sh), '워드마스터 팝업: 주차 크기에 맞춘 문항·허용 오답, 1주차는 누적 복습 없음');
  ok(await p.evaluate(() => /set=wm-basic/.test(gateHref())), '워드마스터 해금 시험 링크에 단어장');
  await p.evaluate(() => closeLockSheet());
  ok(await p.evaluate(() => Utils.dayNum('Day22') === 22 && Utils.dayNum('Day 03') === 3 && Utils.dayNum('x') === 0 &&
    Object.keys(Utils.groupByWeek([['a', '가', 'Day 21'], ['b', '나', 'Day22'], ['c', '다', 'Day 23']], 100)).join() === '21,22,23'), "띄어쓰기 없는 'Day22'도 22주차로 묶음");
  // 해금 시험 화면: 단어장 이름·주차 크기
  await p.goto(BASE + '/gate.html?stu=stu_1&name=' + encodeURIComponent('가나다') + '&set=wm-basic'); await p.waitForTimeout(2000);
  const gt = await p.evaluate(() => ({ step: document.getElementById('rv-step').textContent, cnt: document.getElementById('rv-count').textContent, t: document.getElementById('rv-card').innerText }));
  ok(/WM 고등 Basic/.test(gt.step) && /2주차 열기/.test(gt.step) && gt.cnt === '40문항' && /1주차 전체 시험/.test(gt.t) && /2개까지/.test(gt.t), '해금 시험 화면: 워드마스터 1주차 40문항 ' + JSON.stringify(gt));
  // 문항당 9초: 안내 문구, 타이머 막대, 6초 지나도 그대로 → 9초 지나면 다음 문제 (휴대폰·아이패드 폭)
  ok(/한 문제 9초/.test(gt.t), '시험 안내에 한 문제 9초');
  await p.route(/^https:\/\/words\.test\/start/, (r) => r.request().method() === 'OPTIONS' ? r.fulfill({ status: 204, headers: H }) : r.fulfill({ contentType: 'application/json', headers: H,
    body: JSON.stringify({ id: 'x', kind: 'full', week: 1, secPerQ: 9, items: [0, 1].map((i) => ({ i, en: 'accommodate' + i, opts: ['수용하다', '축적하다', '동반하다', '성취하다'] })) }) }));
  const vp = p.viewportSize();
  await p.evaluate(() => begin()); await p.waitForTimeout(300);
  const t0 = Date.now() - 300;
  const bar = () => p.evaluate(() => { const i = document.getElementById('gt-bar'), b = i.parentElement.getBoundingClientRect(); return { tr: i.style.transition, left: i.getBoundingClientRect().width / b.width, x: b.left, r: b.right, vw: innerWidth, n: document.getElementById('rv-count').textContent }; });
  for (const [tag, w, h, at] of [['phone', 390, 844, 3000], ['ipad', 820, 1180, 6600]]) {
    await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(Math.max(0, t0 + at - Date.now()));
    const b = await bar();
    ok(/width 9s linear/.test(b.tr) && b.n === '1 / 2' && b.x >= 0 && b.r <= b.vw && Math.abs(b.left - (1 - (Date.now() - t0) / 9000)) < 0.12, tag + ' 타이머 막대 ' + at / 1000 + '초 시점 ' + JSON.stringify(b));
    if (process.env.SHOT_DIR) await p.screenshot({ path: path.join(process.env.SHOT_DIR, 'gate-timer-' + tag + '.png') });
  }
  await p.waitForTimeout(Math.max(0, t0 + 9600 - Date.now()));
  ok((await bar()).n === '2 / 2', '9초가 지나면 다음 문제로');
  await p.evaluate(() => { clearTimeout(G.timer); G.test = null; });
  if (vp) await p.setViewportSize(vp);
  await p.goto(BASE + '/vocab.html?stu=stu_1&name=' + encodeURIComponent('가나다')); await p.waitForTimeout(1500);
  await p.evaluate(() => window.loadExtras()); await p.waitForTimeout(300);
  ok(await p.evaluate(() => window.MNEMONICS.open0 === '오픈 연상' && window.EXAMPLES.open0.ko === '열림 영.' && window.EXAMPLES.open1.en === 'Open one.' && window.CONFUSE_PAIRS.length === 1), '예문·연상법·혼동 단어쌍을 서버에서 받아 합침');
  ok(dataAuth.length >= 6 && dataAuth.length % 6 === 0 && dataAuth.every(Boolean), '예문 요청에 로그인 토큰 (' + dataAuth.length + '번)');
  // 로그인 안 한 손님: 서버가 401 → 단어 없이 잠긴 카드만
  const g = await page();
  await mock(g, true);
  await g.goto(BASE + '/vocab.html'); await g.waitForTimeout(1500);
  await g.evaluate(() => selectSet('core')); await g.waitForTimeout(1500);
  await g.click('#rb-week'); await g.waitForTimeout(500);
  const gc = await g.evaluate(() => ({ open: document.querySelectorAll('#week-grid .week-card:not(.locked)').length, locked: [...document.querySelectorAll('#week-grid .week-card.locked')].map((c) => c.innerText.replace(/\s+/g, ' ')) }));
  ok(gc.open === 0 && gc.locked.length === 2 && gc.locked.every((t) => /로그인하면 열려요/.test(t)) && /2~12주차 · 11개 잠김/.test(gc.locked[1]), '손님은 12주 모두 잠김 (로그인하면 열려요) ' + JSON.stringify(gc.locked));
  await g.click('#wk-lock-1'); await g.waitForTimeout(500);
  ok(/로그인하러 가기/.test(await g.evaluate(() => document.getElementById('lk-sheet').innerText)), '손님 팝업은 로그인 안내');
  await g.evaluate(() => closeLockSheet());
  await g.evaluate(() => selectSet('wm-basic')); await g.waitForTimeout(1500);
  await g.click('#rb-week'); await g.waitForTimeout(500);
  const gw = await g.evaluate(() => ({ n: allWords.length, locked: [...document.querySelectorAll('#week-grid .week-card.locked')].map((c) => c.innerText.replace(/\s+/g, ' ')) }));
  ok(gw.n === 0 && gw.locked.length === 2 && gw.locked.every((t) => /로그인하면 열려요/.test(t)) && /2~30주차 · 29개 잠김/.test(gw.locked[1]), '손님은 워드마스터도 30주 모두 잠김 ' + JSON.stringify(gw.locked));
  ok(!p._errs.length && !g._errs.length, '잠긴 주차 화면 오류 없음 ' + p._errs.concat(g._errs).join('|'));
}

// 선생님: 학생 한 명의 단어장별 해금 진도 + 단어장 골라 주차 열기
const SHOT_DIR_JOIN = (tag) => path.join(process.env.SHOT_DIR, 'gate-teacher-' + tag + '.png');
async function gateTeacherSuite() {
  console.log('\n## 선생님 단어장별 해금 관리');
  await reset(JSON.parse(JSON.stringify(BASE_SEED)));
  const H = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
  const WEEKS = { core: 12, 'wm-basic': 30, 'wm-hyper': 25, 'wm-suneung': 50, 'wm-edu': 30, 'ebs-intro': 7, 'ebs-basic': 8, 'ebs-adv': 8 };
  const AT = { core: 2, 'wm-basic': 3 };
  const posts = [];
  const t = await page();
  await t.context().addInitScript(() => { window.WORDS_API_OVERRIDE = 'https://words.test'; });
  await t.route(/^https:\/\/words\.test\//, (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: H });
    const u = new URL(r.request().url());
    if (!/^Bearer \S{20,}/.test(r.request().headers()['authorization'] || '')) return r.fulfill({ status: 401, headers: H, body: '{"error":"login"}' });
    if (u.pathname === '/admin/gates') {
      const set = u.searchParams.get('set');
      const gates = AT[set] ? [{ sid: 'stu_1', week: AT[set], stage: 'full', pending: 0, fails: set === 'wm-basic' ? 3 : 0, alert: set === 'wm-basic', maxWrong: null, cumPass: null }] : [];
      return r.fulfill({ contentType: 'application/json', headers: H, body: JSON.stringify({ set, weeks: WEEKS[set], gates, attempts: [] }) });
    }
    if (u.pathname === '/admin/gate') { const b = JSON.parse(r.request().postData()); posts.push(b); AT[b.set] = b.unlocked || AT[b.set]; return r.fulfill({ contentType: 'application/json', headers: H, body: '{"ok":true}' }); }
    return r.fulfill({ status: 404, headers: H, body: '{}' });
  });
  ok(await teacherToDashboard(t, 'tpw1234'), '선생님 화면');
  // 학생 목록 아래 학생 × 단어장 진도 표
  await t.waitForTimeout(2000);
  const ov = await t.evaluate(() => ({
    head: [...document.querySelectorAll('#gate-ov thead th')].map((th) => th.innerText.trim()),
    rows: [...document.querySelectorAll('#gate-ov tbody tr')].map((tr) => ({ name: tr.querySelector('th').innerText.trim(), cells: [...tr.querySelectorAll('td')].map((td) => ({ t: td.innerText.replace(/\s+/g, ''), c: td.className })) })),
  }));
  const ovA = ov.rows.find((r) => r.name === '가나다'), ovB = ov.rows.find((r) => r.name === '라마바');
  ok(ov.head.length === 9 && ov.rows.length === 3 && ovA && ovA.cells.length === 8 && ovA.cells[0].t === '2/12' && ovA.cells[0].c === 'up' &&
    /^3\/30!$/.test(ovA.cells[1].t) && ovA.cells[1].c === 'alert' && ovA.cells[7].t === '1/8' && ovA.cells[7].c === 'none' && ovB.cells.every((c) => c.c === 'none'),
    '학생별 단어장 진도 표 ' + JSON.stringify(ov));
  if (process.env.SHOT_DIR) for (const [tag, w] of [['phone', 390], ['ipad', 820]]) {
    await t.setViewportSize({ width: w, height: 900 }); await t.waitForTimeout(300);
    await t.locator('#gate-ov-card').screenshot({ path: path.join(process.env.SHOT_DIR, 'gate-overview-' + tag + '.png') });
  }
  await t.evaluate(() => document.querySelectorAll('#gate-ov tbody tr')[0].querySelectorAll('td .gov-cell')[1].click()); await t.waitForTimeout(2500);
  ok(/WM 고등 Basic 3주차까지 열림/.test(await t.evaluate(() => document.getElementById('gate-info').innerText)), '표 칸 누르면 그 학생·단어장 조정 화면');
  await t.evaluate(() => gatePick('core'));
  await t.evaluate(() => showStuDetail('stu_1')); await t.waitForTimeout(2500);
  let rows = await t.evaluate(() => [...document.querySelectorAll('#gate-sets .gate-set')].map((b) => ({ t: b.innerText.replace(/\s+/g, ' ').trim(), on: b.classList.contains('on') })));
  ok(rows.length === 8 && rows.find((r) => /수능 핵심 필수/.test(r.t)).on && rows.some((r) => /수능 핵심 필수 2 \/ 12주/.test(r.t)) && rows.some((r) => /WM 고등 Basic 3 \/ 30주/.test(r.t)) && rows.some((r) => /EBS 중학 실력 1 \/ 8주/.test(r.t)),
    '학생 하나의 단어장 8개 진도 ' + rows.map((r) => r.t).join(' | '));
  await t.evaluate(() => [...document.querySelectorAll('#gate-sets .gate-set')].find((b) => /WM 고등 Basic/.test(b.innerText)).click()); await t.waitForTimeout(400);
  ok(/WM 고등 Basic 3주차까지 열림/.test(await t.evaluate(() => document.getElementById('gate-info').innerText)), '단어장 누르면 그 단어장 진도·연속 불합격 표시');
  await t.evaluate(() => gateMove(1)); await t.waitForTimeout(1500);
  ok(posts.length === 1 && posts[0].set === 'wm-basic' && posts[0].unlocked === 4 && posts[0].sid === 'stu_1', '고른 단어장만 다음 주차 열기 ' + JSON.stringify(posts));
  ok(/WM 고등 Basic 4 \/ 30주/.test(await t.evaluate(() => document.getElementById('gate-sets').innerText.replace(/\s+/g, ' '))) && AT.core === 2, '열고 나면 목록 갱신, 다른 단어장 진도 그대로');
  ok(await t.evaluate(() => document.querySelectorAll('#gate-ov tbody tr')[0].querySelectorAll('td')[1].innerText.replace(/\s+/g, '').startsWith('4/30')), '열고 나면 진도 표도 갱신');
  if (process.env.SHOT_DIR) for (const [tag, w] of [['phone', 390], ['ipad', 820]]) { // 배치 확인용 캡처 (선택)
    await t.setViewportSize({ width: w, height: 900 }); await t.waitForTimeout(400);
    await t.locator('#gate-box').screenshot({ path: SHOT_DIR_JOIN(tag) });
  }
  ok(!t._errs.length, '선생님 해금 관리 오류 없음 ' + t._errs.join('|'));
}

// 학생 관리 기록(roster): 관리자 전용 + 예전 메모 이전 + 수업·수업료 기록과 남은 회차
async function rosterSuite() {
  console.log('\n## 학생 관리 기록');
  const seed = JSON.parse(JSON.stringify(BASE_SEED));
  seed.students.stu_1.memo = '숙제 자주 빠짐';
  await reset(seed);
  const a = await page();
  ok(await studentLogin(a, '가나다', 'abcd'), '학생 A 입장(계정 생성)');
  const t = await page();
  ok(await teacherToDashboard(t, 'tpw1234'), '선생님 화면');
  await setRules(STRICT);
  await t.reload(); await t.waitForTimeout(3500);
  ok((await getJ('roster/stu_1/memo')) === '숙제 자주 빠짐' && (await getJ('students/stu_1/memo')) === null, '예전 메모가 roster로 옮겨지고 학생 기록에서 지워짐');
  ok(await t.evaluate(() => /메모/.test(document.querySelector('.stu-card[data-id="stu_1"]').textContent)), '목록 메모 표시 유지');
  await t.evaluate(() => showStuDetail('stu_1')); await t.waitForTimeout(2500);
  ok((await t.inputValue('#detail-memo')) === '숙제 자주 빠짐', '상세 화면 메모 불러오기');
  await t.evaluate(async () => {
    document.getElementById('rb-per').value = '4'; document.getElementById('rb-fee').value = '50000';
    await saveRosterBilling();
    document.getElementById('ry-date').value = '2026-12-01'; document.getElementById('ry-count').value = '4'; rosterFillAmount();
    await addRosterPayment();
    for (const [d, st] of [['2026-12-02', 'done'], ['2026-12-04', 'absent'], ['2026-12-09', 'done'], ['2026-12-11', 'absentc']]) {
      document.getElementById('rl-date').value = d; document.getElementById('rl-status').value = st;
      document.getElementById('rl-note').value = '단어 ' + d.slice(-2); document.getElementById('rl-next').value = '4주차';
      await addRosterLesson();
    }
    document.getElementById('rp-grade').value = '고2'; await saveRosterProfile();
  });
  await t.waitForTimeout(1000);
  const pay = Object.values((await getJ('roster/stu_1/payments')) || {});
  ok(pay.length === 1 && pay[0].count === 4 && pay[0].amount === 200000, '수업료 4회분 기록 + 1회 금액으로 자동 계산 (' + JSON.stringify(pay[0]) + ')');
  ok(/남은 수업 1회/.test(await t.textContent('#roster-left')), '결석(이월) 빼고 3회 차감 → 남은 1회');
  ok(/남은 1회/.test(await t.textContent('.stu-card[data-id="stu_1"]')), '목록에 남은 회차 표시');
  await t.evaluate(async () => { document.getElementById('rl-date').value = '2026-12-16'; document.getElementById('rl-status').value = 'done'; await addRosterLesson(); });
  ok(/수업료 받을 차례/.test(await t.textContent('#roster-left')), '4회 다 쓰면 수업료 받을 차례');
  await t.evaluate(async () => { document.getElementById('ry-date').value = '2026-12-16'; document.getElementById('ry-count').value = '12'; rosterFillAmount(); await addRosterPayment(); });
  ok(/남은 수업 12회/.test(await t.textContent('#roster-left')), '3달 선불(12회) 기록 → 남은 12회');
  ok((await getJ('roster/stu_1/profile/grade')) === '고2', '학생 정보 저장');
  const rep = await t.evaluate(() => Roster.parentReport('가나다', roster.stu_1, '2026-12-08', '2026-12-14'));
  ok(/12\/09 수업/.test(rep) && /다음 시험 범위: 4주차/.test(rep), '보호자 주간 안내 문장');
  ok(await a.evaluate(async () => { try { const { db, ref, get } = await initDB(); await get(ref(db, 'roster/stu_1')); return false; } catch (e) { return /permission/i.test(e.message); } }), '학생은 자기 관리 기록(메모·수업료)도 못 읽음');
  ok(await a.evaluate(async () => { try { const { db, ref, set } = await initDB(); await set(ref(db, 'roster/stu_1/memo'), 'x'); return false; } catch (e) { return true; } }), '학생은 관리 기록에 못 씀');
  ok(!t._errs.length, '선생님 화면 오류 없음 ' + t._errs.join('|'));
}

// UI 다듬기 (2026-12-22): 채점 한 번만·카드 넘김·북마크 즉시 표시·단어장 불러오기 실패·해금 시험 제출 실패
async function uiPolishSuite() {
  console.log('\n## UI 다듬기 (채점·카드·북마크·불러오기·해금 시험)');
  const p = await studentVocab({ settings: { appName: 'T' }, students: { stu_1: { id: 'stu_1', name: '가나다', password: 'abcd' } } });
  await p.goto(BASE + '/vocab.html?stu=stu_1&name=x'); await p.waitForTimeout(2000);
  // 1) 타이핑 퀴즈: 채점 뒤 Enter는 다시 채점하지 않고 다음 문제로
  await p.evaluate(() => {
    currentMode = 'quiz'; Object.assign(quiz, { words: [['alpha', '첫째'], ['beta', '둘째'], ['gamma', '셋째']], idx: 0, correct: 0, wrong: 0, results: [], history: [], weakStreakMap: {}, wrongCountMap: {} });
    showView('quiz'); renderQuiz();
  });
  await p.fill('#quiz-ans', '첫째'); await p.press('#quiz-ans', 'Enter'); await p.waitForTimeout(300);
  const q1 = await p.evaluate(() => ({ c: quiz.correct, n: quiz.results.length, ro: document.getElementById('quiz-ans').readOnly, idx: quiz.idx }));
  await p.evaluate(() => submitAns()); await p.waitForTimeout(200); // 확인 버튼을 한 번 더 눌러도
  await p.press('#quiz-ans', 'Enter'); await p.waitForTimeout(300);
  const q2 = await p.evaluate(() => ({ c: quiz.correct, n: quiz.results.length, ro: document.getElementById('quiz-ans').readOnly, idx: quiz.idx, v: document.getElementById('quiz-ans').value }));
  ok(q1.c === 1 && q1.n === 1 && q1.ro && q1.idx === 0, '타이핑 퀴즈 채점 뒤 입력칸 잠김 ' + JSON.stringify(q1));
  ok(q2.c === 1 && q2.n === 1 && q2.idx === 1 && !q2.ro && q2.v === '', '채점 뒤 Enter = 다음 문제 (두 번 채점 안 됨) ' + JSON.stringify(q2));
  // 빈칸 채우기도 같음
  await p.evaluate(() => {
    window.EXAMPLES = window.EXAMPLES || {}; EXAMPLES.alpha = { en: 'The alpha test.', ko: '알파 시험.' }; EXAMPLES.beta = { en: 'A beta day.', ko: '베타 날.' };
    Object.assign(blank, { words: [['alpha', '첫째'], ['beta', '둘째']], idx: 0, correct: 0, wrong: 0, results: [] });
    showView('blank'); renderBlank();
  });
  await p.fill('#blank-ans', 'alpha'); await p.press('#blank-ans', 'Enter'); await p.waitForTimeout(300);
  await p.evaluate(() => submitBlank()); await p.waitForTimeout(200);
  await p.press('#blank-ans', 'Enter'); await p.waitForTimeout(300);
  const b1 = await p.evaluate(() => ({ c: blank.correct, n: blank.results.length, idx: blank.idx, ro: document.getElementById('blank-ans').readOnly }));
  ok(b1.c === 1 && b1.n === 1 && b1.idx === 1 && !b1.ro, '빈칸 채우기도 한 번만 채점 + Enter로 다음 ' + JSON.stringify(b1));
  // 2) 플래시카드: 뒤집은 채로 다음 카드 → 앞면으로 바로 돌아옴(다음 단어 뜻이 안 보임), 평가 버튼 숨김, 뒤집기 0.25초
  await p.evaluate(() => { flash.words = [['alpha', '첫째'], ['beta', '둘째'], ['gamma', '셋째']]; flash.idx = 0; showView('flash'); renderFlash(); });
  await p.waitForTimeout(400);
  await p.evaluate(() => flipCard()); await p.waitForTimeout(400);
  const f0 = await p.evaluate(() => ({ ev: getComputedStyle(document.getElementById('self-eval-row')).display, dur: getComputedStyle(document.getElementById('fc-inner')).transitionDuration }));
  const f1 = await p.evaluate(() => new Promise((res) => { flashNext(); requestAnimationFrame(() => {
    const inner = document.getElementById('fc-inner'), t = getComputedStyle(inner).transform;
    res({ flipped: inner.classList.contains('flipped'), t, ev: getComputedStyle(document.getElementById('self-eval-row')).display, ko: document.getElementById('fc-ko').textContent }); }); }));
  ok(f0.ev === 'flex' && f0.dur === '0.25s', '뒤집으면 평가 버튼 보임 + 뒤집기 0.25초 ' + JSON.stringify(f0));
  ok(!f1.flipped && (f1.t === 'none' || /^matrix\(1, 0, 0, 1, 0, 0\)$/.test(f1.t) || /^matrix3d\(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1\)$/.test(f1.t)) && f1.ev === 'none' && f1.ko === '둘째',
    '다음 카드는 돌아가는 애니메이션 없이 바로 앞면 + 평가 버튼 숨김 ' + JSON.stringify(f1));
  // 3) 북마크: 누르자마자 모양 바뀜, 폴더 창 자동으로 안 뜸, 알림에 '폴더에 넣기', 저장 중 두 번 탭 무시, 실패하면 되돌림
  await p.evaluate(() => ensureBookmarks());
  const bm1 = await p.evaluate(() => { document.getElementById('flash-bm-btn').click(); return document.getElementById('flash-bm-btn').getAttribute('aria-pressed'); });
  await p.waitForTimeout(1500);
  const bmDb = Object.values((await getJ('bookmarks/stu_1')) || {}).map((x) => x.word);
  const bm2 = await p.evaluate(() => ({ fp: getComputedStyle(document.getElementById('folder-picker')).display, toast: document.getElementById('app-toast').innerText, role: document.getElementById('app-toast').getAttribute('role') }));
  ok(bm1 === 'true' && bmDb.includes('beta'), '북마크 누르자마자 켜짐 표시 + 저장 (' + bmDb.join(',') + ')');
  ok(bm2.fp === 'none' && /북마크했어요/.test(bm2.toast) && /폴더에 넣기/.test(bm2.toast) && bm2.role === 'status', '폴더 창 자동으로 안 뜨고 알림에 "폴더에 넣기" ' + JSON.stringify(bm2));
  await p.evaluate(() => { const b = document.getElementById('flash-bm-btn'); b.click(); b.click(); b.click(); });
  await p.waitForTimeout(1500);
  const bm3 = await p.evaluate(() => ({ on: isBookmarked('beta'), pr: document.getElementById('flash-bm-btn').getAttribute('aria-pressed'), toast: document.getElementById('app-toast').innerText }));
  const bmDb2 = Object.values((await getJ('bookmarks/stu_1')) || {}).map((x) => x.word);
  ok(!bm3.on && bm3.pr === 'false' && !bmDb2.includes('beta') && /북마크를 뺐어요/.test(bm3.toast) && /되돌리기/.test(bm3.toast), '저장 중 여러 번 탭 = 한 번만 (해제) + "되돌리기" ' + JSON.stringify(bm3));
  await p.evaluate(() => document.querySelector('#app-toast .app-toast-act').click()); await p.waitForTimeout(1500);
  ok(Object.values((await getJ('bookmarks/stu_1')) || {}).some((x) => x.word === 'beta'), '"되돌리기"로 다시 북마크');
  const bm4 = await p.evaluate(async () => {
    const orig = DB.unbookmarkEverywhere; DB.unbookmarkEverywhere = () => Promise.reject(new Error('offline'));
    const b = document.getElementById('flash-bm-btn'); b.click(); const mid = b.getAttribute('aria-pressed');
    await new Promise((r) => setTimeout(r, 800)); DB.unbookmarkEverywhere = orig;
    return { mid, end: b.getAttribute('aria-pressed'), toast: document.getElementById('app-toast').innerText };
  });
  ok(bm4.mid === 'false' && bm4.end === 'true' && /빼지 못했어요/.test(bm4.toast), '저장 실패하면 원래 모양으로 되돌리고 알림 ' + JSON.stringify(bm4));
  // 7) 그만두기·이어하기는 브라우저 확인창 대신 화면 안
  let dialogs = 0; p.on('dialog', () => dialogs++);
  await p.evaluate(() => { showView('quiz'); renderQuiz(); askQuitQuiz(); }); await p.waitForTimeout(300);
  ok(await p.isVisible('#ask-sheet') && /그만할까요/.test(await p.textContent('#ask-sheet')) && dialogs === 0, '퀴즈 그만두기 = 화면 안 확인 시트');
  ok(await p.evaluate(async () => { Utils.toast('가림 검사', { action: '버튼', onAction: () => {} }); askQuitQuiz(); await new Promise((r) => setTimeout(r, 50)); return !document.getElementById('app-toast').classList.contains('show'); }), '확인 시트가 뜨면 알림은 닫힘 (제목 안 가림)');
  await p.click('#ask-sheet .ask-no'); await p.waitForTimeout(300);
  ok(await p.evaluate(() => document.getElementById('view-quiz').style.display === 'block'), '"계속 풀기"면 퀴즈 그대로');
  ok(await p.evaluate(() => getComputedStyle(document.getElementById('vocab-teacher-btn')).display === 'none'), '학생에게는 선생님 모드 아이콘 숨김');
  ok(!p._errs.length, 'UI 다듬기(학습 화면) 오류 없음 ' + p._errs.join('|'));

  // 5) 단어장 불러오기 실패: 화면을 막는 로딩이 남지 않고, 안내 + 다시 시도
  const H = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
  const words = []; for (let i = 0; i < 20; i++) words.push(['w' + i, '뜻' + i, 'Day 1']);
  let failWords = true, submits = [], failSubmit = true, failStart = true;
  const g = await page();
  await g.context().addInitScript(() => { window.WORDS_API_OVERRIDE = 'https://words.test'; });
  await g.route(/^https:\/\/words\.test\//, (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: H });
    const u = new URL(r.request().url());
    if (u.pathname === '/words') return failWords ? r.fulfill({ status: 500, headers: H, contentType: 'application/json', body: '{"error":"x"}' })
      : r.fulfill({ contentType: 'application/json', headers: H, body: JSON.stringify({ set: 'core', upTo: 1, weeks: 12, words }) });
    if (u.pathname === '/state') return r.fulfill({ contentType: 'application/json', headers: H, body: JSON.stringify({ set: 'core', week: 1, weeks: 12, stage: 'full', pending: 0, fullN: 2, maxWrong: 1, cumPass: 45, cumN: 50, secPerQ: 9, fails: 0, wait: null }) });
    if (u.pathname === '/start') {
      if (failStart) { failStart = false; return r.fulfill({ status: 500, headers: H, contentType: 'application/json', body: '{"error":"x"}' }); }
      return r.fulfill({ contentType: 'application/json', headers: H, body: JSON.stringify({ id: 't1', kind: 'full', week: 1, secPerQ: 9, items: [0, 1].map((i) => ({ i, en: 'word' + i, opts: ['가', '나', '다', '라'] })) }) });
    }
    if (u.pathname === '/submit') {
      submits.push(JSON.parse(r.request().postData() || '{}'));
      if (failSubmit) { failSubmit = false; return r.abort(); }
      return r.fulfill({ contentType: 'application/json', headers: H, body: JSON.stringify({ kind: 'full', week: 1, total: 2, correct: 1, passed: true, late: false, unlocked: false, nowWeek: 1, stage: 'wrong', pending: 1, wrong: [['word1', '나']] }) });
    }
    return r.fulfill({ status: 404, headers: H, body: '{}' });
  });
  ok(await studentLogin(g, '가나다', 'abcd'), '학생 입장 (단어 서버 가짜)');
  await g.goto(BASE + '/vocab.html?stu=stu_1&name=' + encodeURIComponent('가나다')); await g.waitForTimeout(1500);
  await g.evaluate(() => selectSet('core')); await g.waitForTimeout(1500);
  const l1 = await g.evaluate(() => ({ load: getComputedStyle(document.getElementById('vocab-loading')).display, err: getComputedStyle(document.getElementById('set-load-err')).display,
    t: document.getElementById('set-load-err').innerText, range: getComputedStyle(document.getElementById('rb-all').closest('.card')).display }));
  ok(l1.load === 'none' && l1.err === 'block' && /불러오지 못했어요/.test(l1.t) && /다시 시도/.test(l1.t) && l1.range === 'none', '단어장 불러오기 실패 → 로딩 사라지고 안내 + 다시 시도 ' + JSON.stringify(l1));
  failWords = false;
  await g.click('#set-load-retry'); await g.waitForTimeout(1500);
  ok(await g.evaluate(() => allWords.length === 20 && getComputedStyle(document.getElementById('set-load-err')).display === 'none' && !document.getElementById('view-set').classList.contains('load-failed')), '"다시 시도"로 단어장 열림');

  // 6) 해금 시험: 시작 실패는 화면 안 안내, 빠른 두 번 탭 무시, 제출 실패해도 답 유지 + 다시 제출
  let gd = 0; g.on('dialog', () => gd++);
  await g.goto(BASE + '/gate.html?stu=stu_1&name=' + encodeURIComponent('가나다') + '&set=core'); await g.waitForTimeout(2000);
  await g.evaluate(() => begin()); await g.waitForTimeout(800);
  ok(gd === 0 && /시작하지 못했어요/.test(await g.textContent('#rv-card')), '시험 시작 실패 = 팝업 대신 화면 안 안내');
  const d1 = await g.evaluate(async () => { await begin(); const bs = document.querySelectorAll('#rv-card .rv-opt'); pick(2, bs[2]); return G.idx; }); // 방금 나온 문제: 무시
  await g.waitForTimeout(350);
  const d2 = await g.evaluate(() => new Promise((res) => { const bs = document.querySelectorAll('#rv-card .rv-opt'); pick(0, bs[0]); const chosen = bs[0].classList.contains('chosen'); pick(1, bs[1]);
    setTimeout(() => res({ chosen, idx: G.idx, a0: G.answers[0] }), 200); }));
  ok(d1 === 0 && d2.chosen && d2.idx === 1 && d2.a0 === 0, '새 문제 0.25초 동안 탭 무시 + 고른 보기 표시 + 두 번 탭은 한 번만 ' + JSON.stringify({ d1, d2 }));
  await g.waitForTimeout(350);
  await g.evaluate(() => { const bs = document.querySelectorAll('#rv-card .rv-opt'); pick(3, bs[3]); }); await g.waitForTimeout(1500);
  const s1 = await g.evaluate(() => ({ t: document.getElementById('rv-card').innerText, btn: !!document.getElementById('gt-resubmit'), pend: JSON.parse(sessionStorage.getItem(PEND_KEY) || 'null') }));
  ok(/제출하지 못했어요/.test(s1.t) && s1.btn && s1.pend && s1.pend.id === 't1' && s1.pend.answers.join() === '0,3', '제출 실패 → 답 보관 + "다시 제출" ' + JSON.stringify(s1.pend));
  await g.click('#gt-resubmit'); await g.waitForTimeout(1500);
  const s2 = await g.evaluate(() => ({ step: document.getElementById('rv-step').textContent, pend: sessionStorage.getItem(PEND_KEY) }));
  ok(s2.step === '결과' && s2.pend === null && submits.length === 2 && submits[1].id === 't1' && submits[1].answers.join() === '0,3', '"다시 제출"로 같은 답 제출 → 결과 ' + JSON.stringify({ s2, n: submits.length }));
  ok(!g._errs.length, 'UI 다듬기(불러오기·해금 시험) 오류 없음 ' + g._errs.join('|'));
}

// 내 단어 폴더 + 사진으로 넣기: 실제 사진 파일(tests/fixtures)을 진짜 읽기 파일(vendor/)로 읽음
async function photoWordsSuite() {
  console.log('\n## 내 단어 폴더·사진으로 넣기');
  const key = (w) => Buffer.from(encodeURIComponent(w.toLowerCase())).toString('base64').replace(/=/g, '');
  const wk = (w) => Buffer.from(w).toString('base64').replace(/=/g, '');
  const p = await studentVocab({
    settings: { appName: 'T' },
    students: { stu_1: { id: 'stu_1', name: '가나다', password: 'abcd' } },
    myWords: { stu_1: { [key('Kettle')]: { word: 'Kettle', ko: '내 주전자', aiKo: '내 주전자', createdAt: 5 }, [key('whisker')]: { word: 'whisker', ko: '수염', aiKo: '수염', createdAt: 6, folders: { my_1: true } } } },
    folders: { stu_1: { my_1: { name: '학교 2과', kind: 'my', createdAt: 1 }, f1: { name: '시험', words: { [wk('Stumble')]: { word: 'Stumble', ko: '비틀거리다' } } } } },
  });
  const asked = [];
  await p.context().addInitScript(() => { window.WORDS_API_OVERRIDE = 'https://words.test'; });
  await p.route(/^https:\/\/words\.test\//, (r) => {
    const H = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: H });
    if (/\/lookup$/.test(r.request().url())) { asked.push(...JSON.parse(r.request().postData()).words); return r.fulfill({ contentType: 'application/json', headers: H, body: JSON.stringify({ found: { compelling: '강렬한, 설득력 있는' } }) }); }
    return r.fulfill({ status: 404, headers: H, body: '{}' });
  });
  const sent = []; p.on('request', (q) => { if (/^https?:/.test(q.url()) && !/localhost|127\.0\.0\.1|words\.test|gstatic|jsdelivr|googleapis|image\.pollinations\.ai\/prompt/.test(q.url())) sent.push(q.url()); });
  await p.goto(BASE + '/vocab.html?stu=stu_1&name=x&go=mywords'); await p.waitForSelector('#mywords-panel', { state: 'visible', timeout: 15000 }); await p.waitForTimeout(1500);
  const shot = async (n) => { if (process.env.SHOT_DIR) for (const [tag, w, h] of [['phone', 390, 844], ['ipad', 820, 1180]]) { await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(250); await p.screenshot({ path: path.join(process.env.SHOT_DIR, 'photo-' + n + '-' + tag + '.png') }); } await p.setViewportSize({ width: 390, height: 844 }); };
  const chips = () => p.$$eval('#mw-folders .mw-chip', (b) => b.map((x) => x.innerText.trim() + (x.getAttribute('aria-pressed') === 'true' ? '*' : '')).join('|'));
  ok((await chips()) === '전체 2*|학교 2과 1|+ 새 폴더', '내 단어 폴더 줄 (북마크 폴더는 안 섞임) ' + await chips());

  // 폴더 만들기 → 들어감
  await p.click('.mw-add'); await p.type('#mw-new-name', '학교 3과'); await p.click('#mw-new button'); await p.waitForTimeout(600);
  ok((await chips()) === '전체 2|학교 2과 1|학교 3과 0*|+ 새 폴더' && /비어 있어요/.test(await p.innerText('#mywords-list')), '폴더를 만들면 바로 들어감 ' + await chips());
  await shot('1-folder');

  // 사진 버튼 → 카메라/앨범 → 읽기 → 확인
  await p.click('.mw-photo'); await p.waitForSelector('#ask-sheet'); await p.waitForTimeout(300); await shot('2-sheet');
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('#ask-sheet .ask-no')]);
  await fc.setFiles(path.join(__dirname, 'fixtures/photo-list.jpg'));
  await p.waitForSelector('#photo-words'); await p.waitForTimeout(150); await shot('3-reading');
  await p.waitForSelector('.pw-rows', { timeout: 60000 });
  const rows = () => p.$$eval('.pw-row', (l) => l.map((x) => ({ w: x.querySelector('.pw-en').value, ko: x.querySelector('.pw-ko').value, on: x.querySelector('[data-f="on"]').checked, note: x.querySelector('.pw-src').innerText + ' ' + x.querySelector('.pw-note').innerText })));
  let R = await rows(); const at = (w) => R.find((x) => x.w === w) || {};
  ok(R.map((x) => x.w).join() === 'stumble,resilient,photosynthesis,look forward to,reluctantly,hibernate,whisker,conundrum,compelling,kettle', '사진 속 단어 10개를 순서대로 ' + R.map((x) => x.w));
  ok(/동면/.test(at('hibernate').ko) && /사전 뜻/.test(at('hibernate').note) && at('compelling').ko === '강렬한, 설득력 있는' && /단어장 뜻/.test(at('compelling').note), '뜻 자동: 단어장 먼저, 없으면 사전');
  ok(!at('whisker').on && /학교 2과/.test(at('whisker').note) && !at('stumble').on && /북마크 시험/.test(at('stumble').note), '다른 폴더에 있는 단어는 알리고 빼 둠 ' + at('whisker').note + ' / ' + at('stumble').note);
  ok(/2개 있어요/.test(await p.innerText('.pw-dup')) && /8개 넣기/.test(await p.innerText('.pw-foot')), '겹침 알림 ' + (await p.innerText('.pw-dup')).replace(/\s+/g, ' '));
  ok(at('kettle').on && at('kettle').ko === '내 주전자', '폴더 없이 저장해 둔 단어는 내 뜻 그대로 폴더에 넣기');
  await shot('4-check');
  await p.click('[data-act="dup"]'); ok(/10개 넣기/.test(await p.innerText('.pw-foot')), '"그래도 넣기"로 겹친 단어도 함께');
  await p.click('[data-act="dup"]'); ok(/8개 넣기/.test(await p.innerText('.pw-foot')), '다시 빼기');
  // 고치기: 뜻·철자, 하나 빼기
  await p.fill('.pw-row:nth-child(6) .pw-ko', '겨울잠을 자다');
  await p.click('.pw-row:nth-child(8) .pw-tick');
  await p.fill('.pw-row:nth-child(5) .pw-en', 'whisper'); await p.press('.pw-row:nth-child(5) .pw-en', 'Tab'); await p.waitForTimeout(500);
  R = await rows(); ok(/속삭/.test(R[4].ko), '철자를 고치면 뜻을 다시 찾음 ' + JSON.stringify(R[4]));
  ok(/7개 넣기/.test(await p.innerText('.pw-foot')), '하나 빼면 개수도 줄어듦 ' + await p.innerText('.pw-foot'));
  await p.click('[data-act="save"]'); await p.waitForSelector('#photo-words', { state: 'detached', timeout: 8000 }); await p.waitForTimeout(500);
  const fid = Object.keys(await getJ('folders/stu_1')).find((k) => /^my_\d{5,}/.test(k)), db = await getJ('myWords/stu_1');
  const inF = Object.values(db).filter((w) => w.folders && w.folders[fid]).map((w) => w.word).sort().join();
  ok(inF === 'Kettle,compelling,hibernate,look forward to,photosynthesis,resilient,whisper', '고른 단어만 그 폴더에 저장 ' + inF);
  ok(db[key('hibernate')].ko === '겨울잠을 자다' && db[key('kettle')].ko === '내 주전자' && db[key('kettle')].createdAt === 5 && !db[key('whisker')].folders[fid], '고친 뜻 저장, 원래 있던 단어는 그대로');
  ok((await chips()) === '전체 8|학교 2과 1|학교 3과 7*|+ 새 폴더' && /^7개/.test(await p.innerText('#word-cnt-badge')), '폴더 개수·학습 단어 수 ' + await chips());
  ok(sent.length === 0 && !asked.some((w) => /[^a-z' -]/.test(w)), '사진은 밖으로 안 나감 (뜻 찾기에 영어 단어만) ' + sent.join());
  await shot('5-saved');

  // 지문 사진: 모르는 단어만 눌러서
  await p.evaluate(() => enterMyFolder('my_1')); await p.waitForTimeout(400);
  await p.setInputFiles('#mw-cam', path.join(__dirname, 'fixtures/photo-passage.jpg')); await p.waitForSelector('.pw-chips', { timeout: 60000 });
  const cw = await p.$$eval('.pw-chip', (b) => b.map((x) => x.innerText));
  ok(cw.includes('intuition') && cw.includes('deliberate') && !cw.includes('that') && await p.isDisabled('.pw-go'), '지문은 모르는 단어 고르기 화면 ' + cw.length + '개');
  for (const w of ['intuition', 'hazardous', 'overestimate']) await p.click('.pw-chip:text-is("' + w + '")');
  await shot('6-choose');
  await p.click('[data-act="next"]'); await p.waitForSelector('.pw-rows');
  R = await rows(); ok(R.length === 3 && R.every((x) => x.on && x.ko), '고른 단어만 뜻과 함께 ' + JSON.stringify(R.map((x) => [x.w, x.ko])));
  await p.click('[data-act="more"]'); await p.click('.pw-chip:text-is("hazardous")'); await p.click('[data-act="next"]'); await p.waitForSelector('.pw-rows'); R = await rows();
  ok(R.map((x) => x.w).join() === 'intuition,overestimate', '돌아가서 다시 고르기');
  await p.click('[data-act="close"]'); await p.waitForSelector('#ask-sheet'); await p.waitForTimeout(250); ok(/저장하지 않고 닫을까요/.test(await p.innerText('#ask-sheet')), '저장 안 하고 닫으면 물어봄');
  await p.click('#ask-sheet .ask-yes'); await p.waitForTimeout(400); ok(!(await p.$('#photo-words')), '닫힘');
  // 영어가 없는 사진·깨진 파일
  await p.setInputFiles('#mw-album', { name: 'a.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('nope') }); await p.waitForSelector('#photo-words .es-title', { timeout: 60000 });
  ok(/열 수 없어요/.test(await p.innerText('#photo-words')), '깨진 사진 안내'); await p.click('[data-act="close"]');

  // 직접 적기: 다른 폴더에 있으면 물어봄
  await p.evaluate(() => { openAddMyWordPopup(); document.getElementById('myword-en-input').value = 'Hibernate'; document.getElementById('myword-ko-input').value = '동면'; saveMyWordWithAI(); });
  await p.waitForSelector('#ask-sheet'); ok(/‘학교 3과’ 폴더에 이미 있는 단어/.test(await p.innerText('#ask-sheet')), '직접 적을 때도 겹침 알림');
  await p.click('#ask-sheet .ask-no'); await p.evaluate(() => closeAddMyWordPopup()); await p.waitForTimeout(300);
  // 폴더에서만 빼기, 폴더 지우기
  await p.evaluate((k) => { enterMyFolder('my_1'); openMyWordDetail(k); }, key('whisker')); await p.click('#myword-out-btn'); await p.waitForTimeout(500);
  ok((await getJ('myWords/stu_1/' + key('whisker'))).ko === '수염' && !(await getJ('myWords/stu_1/' + key('whisker'))).folders, '폴더에서만 빼면 단어는 남음');
  await p.evaluate((f) => enterMyFolder(f), fid); await p.waitForTimeout(300); await p.click('#mw-delete'); await p.click('#ask-sheet .ask-yes'); await p.waitForTimeout(700);
  const after = await getJ('myWords/stu_1'); ok(Object.keys(after).length === 8 && !Object.values(after).some((w) => w.folders) && !(await getJ('folders/stu_1/' + fid)) && !!(await getJ('folders/stu_1/f1')), '폴더를 지워도 단어·북마크 폴더는 그대로');
  await p.evaluate(() => { showView('folders'); return loadFolders(); }); await p.waitForTimeout(300);
  ok(!/학교/.test(await p.innerText('#folder-list')) && /시험/.test(await p.innerText('#folder-list')), '북마크 폴더 화면에 내 단어 폴더가 안 보임');
  ok(!p._errs.length, '사진 등록 화면 오류 없음 ' + p._errs.join('|'));
}

async function wordExampleSuite() {
  console.log('\n## 내 단어 예문 (AI·단어장)');
  const key = (w) => Buffer.from(encodeURIComponent(w.toLowerCase())).toString('base64').replace(/=/g, '');
  const p = await studentVocab({
    settings: { appName: 'T' },
    students: { stu_1: { id: 'stu_1', name: '가나다', password: 'abcd' } },
    myWords: { stu_1: {
      [key('novel')]: { word: 'novel', ko: '새로운', aiKo: '새로운', createdAt: 1, koSrc: 'dict' },   // 단어장 예문은 '소설' → 안 붙어야 함
      [key('bear')]: { word: 'bear', ko: '곰', aiKo: '곰', createdAt: 2, koSrc: 'dict' },              // 단어장 예문과 뜻이 같음
      [key('fine')]: { word: 'fine', ko: '좋은', aiKo: '좋은', createdAt: 3, example: { en: 'I feel fine.', ko: '나는 기분이 좋다.' } },
    } },
  });
  let mode = 'ok'; const asked = [];
  await p.context().addInitScript(() => { window.WORDS_API_OVERRIDE = 'https://words.test'; });
  await p.route(/^https:\/\/words\.test\//, async (r) => {
    const H = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, J = (st, o) => r.fulfill({ status: st, contentType: 'application/json', headers: H, body: JSON.stringify(o) });
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: H });
    if (/\/data\?name=examples$/.test(r.request().url())) return J(200, { novel: { en: 'She is reading a mystery novel.', ko: '그녀는 미스터리 소설을 읽고 있다.' }, bear: { en: 'A bear appeared near the campsite.', ko: '곰 한 마리가 야영지 근처에 나타났다.' } });
    if (/\/example$/.test(r.request().url())) {
      const b = JSON.parse(r.request().postData()); asked.push(b.word + '=' + b.ko);
      if (mode === 'limit') return J(429, { error: 'limit' });
      if (mode === 'down') return J(503, { error: 'ai' });
      if (mode === 'slow') await new Promise((x) => setTimeout(x, 1500));
      return J(200, { en: 'This is a ' + b.word + ' <b>sentence</b> for you.', ko: '이것은 ' + b.ko + ' 문장이다.' });
    }
    return J(404, {});
  });
  const direct = []; p.on('request', (q) => { if (/anthropic/.test(q.url())) direct.push(q.url()); });
  await p.goto(BASE + '/vocab.html?stu=stu_1&name=x&go=mywords'); await p.waitForSelector('#mywords-panel', { state: 'visible', timeout: 15000 });
  await p.waitForFunction(() => window.EXAMPLES && window.EXAMPLES.novel, null, { timeout: 15000 }); await p.waitForTimeout(500);
  const shot = async (n) => { if (process.env.SHOT_DIR) { await p.waitForTimeout(200); await p.screenshot({ path: path.join(process.env.SHOT_DIR, 'example-' + n + '.png') }); } };
  const body = () => p.innerText('#myword-detail-body'), open = (w) => p.evaluate((k) => openMyWordDetail(k), key(w));
  const add = async (w, ko) => { await p.evaluate(() => openAddMyWordPopup()); await p.fill('#myword-en-input', w); await p.fill('#myword-ko-input', ko); await p.click('#myword-save-btn'); };
  const saved = (w) => getJ('myWords/stu_1/' + key(w)), closed = () => p.waitForSelector('#add-myword-popup', { state: 'hidden' });

  // 상세: 뜻이 맞는 단어장 예문만 보여 줌
  await open('bear'); ok(/A bear appeared/.test(await body()) && /다른 예문 만들기/.test(await body()) && !asked.length, '사진으로 넣은 단어: 뜻이 맞는 단어장 예문이 바로 나옴'); await shot('1-book');
  await open('novel'); ok(!/mystery/.test(await body()) && /예문이 아직 없어요/.test(await body()), '뜻이 다른 단어장 예문은 안 붙음'); await shot('2-none');
  mode = 'limit'; await p.click('#myword-ex-regen-wrap button'); await p.waitForTimeout(400); ok(/오늘 만들 수 있는 예문을 다 썼어요/.test(await body()) && /다시 만들기/.test(await body()), '하루 횟수를 다 쓰면 이유가 나옴'); await shot('3-limit');
  mode = 'ok'; await p.click('#myword-ex-regen-wrap button'); await p.waitForTimeout(700);
  ok(/This is a novel <b>sentence<\/b>/.test(await body()) && (await saved('novel')).example.ko === '이것은 새로운 문장이다.', '예문 만들기 → 보이고 저장됨 (태그는 글자로)'); await shot('4-made');
  await p.evaluate(() => { document.getElementById('myword-detail-popup').style.display = 'none'; });

  // 직접 적어 저장: 단어 먼저, 예문은 이어서
  mode = 'slow'; await add('kettle', '주전자'); await closed(); let d = await saved('kettle');
  ok(d.ko === '주전자' && !d.example && /예문을 만들고 있어요/.test(await p.innerText('body')), '단어는 바로 저장되고 예문은 만드는 중'); await shot('5-saving');
  await p.waitForTimeout(2200); d = await saved('kettle'); ok(d.example && /주전자/.test(d.example.ko) && asked.includes('kettle=주전자'), '이어서 예문이 저장됨 ' + JSON.stringify(d.example));
  // 만드는 사이 지우면 되살아나지 않음
  await add('ghost', '유령'); await closed(); await p.evaluate((k) => { _currentMyWordKey = k; deleteMyWordConfirm(); }, key('ghost'));
  await p.click('#ask-sheet .ask-yes'); await p.waitForTimeout(2300);
  ok((await saved('ghost')) === null, '예문을 만드는 사이 지운 단어는 되살아나지 않음 ' + JSON.stringify(await saved('ghost')));
  // 실패: 단어·뜻은 남고 알려 줌
  mode = 'down'; await add('whisker', '수염'); await closed(); await p.waitForTimeout(500); d = await saved('whisker');
  ok(d.ko === '수염' && !d.example && /단어는 저장됐어요. 예문을 만들지 못했어요/.test(await p.innerText('body')), '예문이 안 되면 단어는 남고 알려 줌'); await shot('6-fail');
  // 뜻을 바꿔 다시 넣으면 예전 뜻의 예문은 지워짐
  await add('fine', '벌금'); await p.waitForSelector('#ask-sheet'); await p.click('#ask-sheet .ask-yes'); await closed(); await p.waitForTimeout(500); d = await saved('fine');
  ok(d.ko === '벌금' && !d.example, '뜻을 바꾸면 예전 예문은 안 남음 ' + JSON.stringify(d));

  // 오답 화면의 예문 버튼
  mode = 'ok'; await p.evaluate(() => { const e = document.createElement('div'); e.id = 'ai-ex-wrap-77'; e.innerHTML = '<button>예문</button>'; document.body.appendChild(e); return generateAIExample('ladle', '국자', 77); });
  ok(/This is a ladle <b>/.test(await p.innerText('#ai-ex-wrap-77')) && /국자/.test(await p.innerText('#ai-ex-wrap-77')), '오답 화면에서도 예문');
  mode = 'down'; await p.evaluate(() => { document.getElementById('ai-ex-wrap-77').innerHTML = '<button>예문</button>'; return generateAIExample('ladle', '국자', 77); });
  ok(/만들지 못했어요/.test(await p.innerText('#ai-ex-wrap-77')) && !!(await p.$('#ai-ex-wrap-77 button')), '오답 화면 실패: 이유와 다시 누를 버튼');
  ok(!direct.length && !p._errs.length, '키 없는 직접 호출 없음, 화면 오류 없음 ' + direct.concat(p._errs).join('|'));
}

async function feedbackSuite() {
  console.log('\n## 퀴즈 오답 분석 (AI)');
  const p = await studentVocab({ settings: { appName: 'T' }, students: { stu_1: { id: 'stu_1', name: '가나다', password: 'abcd' } } });
  let mode = 'ok'; const asked = [], direct = [];
  await p.context().addInitScript(() => { window.WORDS_API_OVERRIDE = 'https://words.test'; });
  await p.route(/^https:\/\/words\.test\//, async (r) => {
    const H = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, J = (st, o) => r.fulfill({ status: st, contentType: 'application/json', headers: H, body: JSON.stringify(o) });
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: H });
    if (!/\/feedback$/.test(r.request().url())) return J(404, {});
    asked.push(JSON.parse(r.request().postData()));
    if (mode === 'limit') return J(429, { error: 'limit' });
    if (mode === 'down') return J(503, { error: 'ai' });
    if (mode === 'blank') return J(200, { total: 3, blank: 3, seen: 0, ai: false, rows: [] });
    if (mode === 'slow') await new Promise((x) => setTimeout(x, 1200));
    const row = (word, ko, answer, kind, similar) => ({ word, ko, answer, kind, similar });
    return J(200, { total: 14, blank: 2, seen: 10, ai: true, rows: [row('reluctant', '꺼리는, 마지못한', '거절하다', 'form'), row('adapt', '적응하다', '채택하다', 'similar', 'adopt'), row('contribute', '기여하다, 공헌하다, 원인이 되다', '~의 탓으로 돌리다', 'similar', 'attribute'),
      row('conceal', '숨기다, 감추다', '드러내다', 'opposite'), row('commute', '통근하다', '<b>출퇴근</b>', 'same'), row('climate', '기후', '날씨', 'related'), row('harvest', '수확하다', '바보', 'none'), row('sincere', '진실한', '빠른', 'none'), row('vague', '모호한', '용감한', 'none'), row('dense', '밀집한', '춤', 'none')] });
  });
  p.on('request', (q) => { if (/anthropic/.test(q.url())) direct.push(q.url()); });
  await p.goto(BASE + '/vocab.html?stu=stu_1&name=x'); await p.waitForTimeout(2000);
  const W = [['adapt', '적응하다', '채택하다'], ['affect', '영향을 미치다', '효과'], ['reluctant', '꺼리는, 마지못한', '거절하다'], ['vague', '모호한', '몰라']];
  // 타이핑 퀴즈를 실제로 풀어 결과 화면까지 (n개 틀림, 나머지는 맞힘)
  const play = async (n) => {
    await p.evaluate((ws) => { currentMode = 'quiz'; Object.assign(quiz, { words: ws.map((w) => [w[0], w[1]]), idx: 0, correct: 0, wrong: 0, results: [], history: [], weakStreakMap: {}, wrongCountMap: {} }); showView('quiz'); renderQuiz(); }, W);
    for (let i = 0; i < W.length; i++) { await p.fill('#quiz-ans', i < n ? W[i][2] : W[i][1].split(',')[0]); await p.evaluate(() => submitAns()); await p.waitForTimeout(60); await p.evaluate(() => nextWord()); await p.waitForTimeout(60); }
    await p.waitForSelector('#view-result', { state: 'visible' });
  };
  const box = () => p.innerText('#ai-feedback-content'), btn = () => p.innerText('#ai-feedback-btn'), vis = (s) => p.isVisible(s);
  const press = () => p.evaluate(() => document.getElementById('ai-feedback-btn').click()); // 배지·레벨 팝업이 떠 있어도 눌리게
  const shot = async (n) => { if (!process.env.SHOT_DIR) return; for (const [tag, w, h] of [['phone', 390, 844], ['small', 320, 640], ['ipad', 820, 1180]]) for (const th of ['light', 'dark']) {
    await p.setViewportSize({ width: w, height: h }); await p.evaluate((t) => document.documentElement.setAttribute('data-theme', t), th); await p.waitForTimeout(150);
    await p.locator('#ai-feedback-wrap').scrollIntoViewIfNeeded(); await p.screenshot({ path: path.join(process.env.SHOT_DIR, `fb-${n}-${tag}-${th}.png`), fullPage: true }); }
    await p.setViewportSize({ width: 390, height: 844 }); await p.evaluate(() => document.documentElement.setAttribute('data-theme', 'light')); };

  await play(2); ok(!(await vis('#ai-feedback-wrap')), '틀린 단어가 1~2개면 분석 버튼 없음');
  await play(4); ok(await vis('#ai-feedback-btn') && /분석 받기/.test(await btn()) && !(await vis('#ai-feedback-content')), '3개 이상 틀리면 분석 버튼');
  await press(); await p.waitForTimeout(400); let t = await box();
  ok(/뜻을 쓴 답 10개를 봤어요. 뜻을 안 쓴 2개는 뺐어요. 한 번에 10개까지만 봐서 2개는 빠졌어요/.test(t) && /철자가 비슷한 단어와 헷갈렸어요[\s\S]*adopt의 뜻[\s\S]*반대로 썼어요[\s\S]*말의 꼴[\s\S]*거의 맞았어요[\s\S]*안 외워졌어요[\s\S]*번갈아 세 번 말해 보세요: adapt–adopt, contribute–attribute/.test(t) && /<b>출퇴근<\/b>/.test(t) && !/바보/.test(t) && /틀릴 수 있어요/.test(t) && /분석 완료/.test(await btn()), '분석이 나옴 (태그는 글자로) ' + t.slice(0, 60));
  ok(JSON.stringify(Object.keys(asked[0])) === '["items"]' && asked[0].items.length === 4 && JSON.stringify(Object.keys(asked[0].items[0])) === '["word","ko","input"]' && asked[0].items[0].input === '채택하다', '틀린 단어·뜻·답만 보냄 ' + JSON.stringify(asked[0]));
  ok(await p.evaluate(() => { const w = document.getElementById('ai-feedback-wrap'); return w.scrollWidth <= w.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth; }), '가로로 넘치지 않음'); await shot('1-ok');
  mode = 'down'; await play(4); ok(!(await vis('#ai-feedback-content')) && /분석 받기/.test(await btn()), '새 퀴즈를 끝내면 처음 상태로');
  await press(); await p.waitForTimeout(400);
  ok(/가져오지 못했어요/.test(await box()) && /다시 시도/.test(await btn()) && await p.isEnabled('#ai-feedback-btn'), 'AI가 안 되면 완료로 안 보이고 다시 누를 수 있음'); await shot('2-down');
  mode = 'ok'; await press(); await p.waitForTimeout(400); ok(/번갈아/.test(await box()), '다시 누르면 나옴');
  mode = 'limit'; await play(4); await press(); await p.waitForTimeout(400);
  ok(/오늘 받을 수 있는 분석을 다 썼어요/.test(await box()) && !(await vis('#ai-feedback-btn')), '한도가 차면 이유만, 완료로 안 보임'); await shot('3-limit');
  mode = 'blank'; await play(4); ok(await vis('#ai-feedback-btn'), '다음 퀴즈에서는 버튼이 다시 보임'); await press(); await p.waitForTimeout(400);
  ok(/뜻을 쓴 답이 없어서/.test(await box()) && !(await vis('#ai-feedback-btn')), '쓴 답이 없으면 그렇다고 알려 줌'); await shot('4-blank');
  // 기다리는 사이 다른 퀴즈를 끝내면 앞 분석이 새 결과에 붙지 않음
  mode = 'slow'; await play(4); await press(); await play(4); await p.waitForTimeout(1500);
  ok(!(await vis('#ai-feedback-content')) && /분석 받기/.test(await btn()), '늦게 온 앞 퀴즈 분석은 버림');
  // 4지선다·속도 인식 결과에는 앞 퀴즈 분석이 남지 않음
  await p.evaluate(() => { quiz.results = [1, 2, 3].map((i) => ({ word: 'w' + i, ko: '뜻', correct: false })); showResult(0, 3); renderResultDetail(0, 3); });
  ok(!(await vis('#ai-feedback-wrap')), '다른 방식의 결과 화면에는 앞 퀴즈 분석이 안 남음');
  ok(!direct.length && !p._errs.length, '키 없는 직접 호출 없음, 화면 오류 없음 ' + direct.concat(p._errs).join('|'));
}

// 4지선다·해금 시험 결과: 고른 오답이 어떤 단어의 뜻인지 (AI 없음)
async function pickSuite() {
  console.log('\n## 고른 오답 풀이 (4지선다·해금 시험)');
  const H = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, calls = [];
  const p = await studentVocab({ settings: { appName: 'T' }, students: { stu_1: { id: 'stu_1', name: '가나다', password: 'abcd' } } });
  let result = null;
  await p.context().addInitScript(() => { window.WORDS_API_OVERRIDE = 'https://words.test'; });
  await p.route(/^https:\/\/words\.test\//, (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: H });
    const u = new URL(r.request().url()), J = (st, o) => r.fulfill({ status: st, contentType: 'application/json', headers: H, body: JSON.stringify(o) }); calls.push(u.pathname);
    if (u.pathname === '/state') return J(200, { set: 'core', week: 2, weeks: 12, stage: 'full', pending: 0, fullN: 150, maxWrong: 5, cumPass: 45, cumN: 50, secPerQ: 9, fails: 0, wait: null });
    if (u.pathname === '/submit') return J(200, result);
    return J(404, {});
  });
  const shot = async (n) => { if (!process.env.SHOT_DIR) return; for (const [tag, w, h] of [['phone', 390, 844], ['small', 320, 640], ['ipad', 820, 1180]]) for (const th of ['light', 'dark']) {
    await p.setViewportSize({ width: w, height: h }); await p.evaluate((t) => document.documentElement.setAttribute('data-theme', t), th); await p.waitForTimeout(150);
    await p.screenshot({ path: path.join(process.env.SHOT_DIR, `pick-${n}-${tag}-${th}.png`), fullPage: true }); }
    await p.setViewportSize({ width: 390, height: 844 }); await p.evaluate(() => document.documentElement.setAttribute('data-theme', 'light')); };
  const fits = (sel) => p.evaluate(async (s) => { const o = []; for (const e of document.querySelectorAll(s + ', ' + s + ' *')) if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline') o.push(e.className || e.tagName); return document.documentElement.scrollWidth <= innerWidth && !o.length ? '' : 'x ' + o.join(); }, sel);
  await p.goto(BASE + '/vocab.html?stu=stu_1&name=x'); await p.waitForTimeout(2000);

  // 실제로 눌러서 풀기: 단어 4개라 보기는 늘 네 뜻 전부. picks = 누를 뜻
  const W = [['adapt', '적응하다'], ['adopt', '채택하다, 입양하다'], ['vague', '모호한'], ['climate', '기후']];
  const play = async (words, picks) => {
    await p.evaluate((a) => { currentMode = 'choice'; window._lastRunMode = 'choice'; allWords = a.all; Object.assign(choice, { words: a.words, idx: 0, correct: 0, wrong: 0, combo: 0, maxCombo: 0, results: [] }); showView('choice'); renderChoice(); }, { all: W, words });
    for (let i = 0; i < words.length; i++) { await p.waitForFunction((n) => choice.idx === n && !document.querySelector('#choice-options button').disabled, i);
      await p.evaluate((ko) => [...document.querySelectorAll('#choice-options button')].find((b) => b.textContent.trim() === ko).click(), picks[i]);
      if (picks[i] !== words[i][1]) { await p.waitForTimeout(400); await p.evaluate(() => document.querySelectorAll('#choice-options button')[choice.currentAnswerIdx].click()); } } // 틀리면 한 번 더 고름
    await p.waitForSelector('#view-result', { state: 'visible' });
  };
  const plain = (s) => s.replace(/\u00a0/g, ' '), list = async () => plain(await p.innerText('#res-list'));
  await play(W, ['채택하다, 입양하다', '채택하다, 입양하다', '기후', '모호한']);
  let t = await list();
  ok(/틀린 단어 \(3개\)\s*철자가 비슷한 단어와 헷갈렸을 수 있어요\s*두 단어를 나란히[^\n]*\s*adapt\s*적응하다\s*내 답: ‘채택하다, 입양하다’ \(adopt의 뜻\)\s*그 밖에 틀린 단어\s*vague\s*모호한\s*내 답: ‘기후’ \(climate의 뜻\)\s*climate/.test(t), '4지선다: 고른 뜻이 어떤 단어의 뜻인지, 비슷한 철자가 먼저 ' + t.replace(/\s+/g, ' '));
  ok(!(await p.isVisible('#ai-feedback-wrap')) && !calls.includes('/feedback'), '분석 버튼 없이 바로 나오고 AI를 안 부름');
  ok(!(await fits('#res-list')), '4지선다 결과가 넘치지 않음 ' + await fits('#res-list')); await shot('1-choice');
  await p.evaluate(() => showWrong()); t = plain(await p.innerText('#wrong-list'));
  ok(/내 답: ‘채택하다, 입양하다’ \(adopt의 뜻\)/.test(t) && !/안 씀/.test(t), '오답 노트에도 고른 답'); await shot('2-note');
  await play(W.slice(2), ['기후', '모호한']); t = await list();
  ok(!/헷갈렸을|그 밖에/.test(t) && /‘기후’ \(climate의 뜻\)/.test(t), '비슷한 철자가 없으면 제목 없이 목록만 ' + t.replace(/\s+/g, ' '));
  await play(W, W.map((w) => w[1])); ok((await list()).trim() === '', '다 맞히면 목록 없음');
  // 많이 틀리면: 비슷한 철자는 다, 합쳐 5개까지
  await p.evaluate(() => { quiz.results = [['adapt', '적응하다', '채택하다', 'adopt'], ['contribute', '기여하다, 공헌하다, 원인이 되다', '~의 탓으로 돌리다, ~의 결과로 보다', 'attribute']].concat([...Array(18).keys()].map((i) => ['misunderstanding' + 'abcdefghijklmnopqr'[i], '오해, 의견 차이, 잘못된 해석', '받아들이다, 수용하다, 환영하다', 'embrace'])).map((x) => ({ word: x[0], ko: x[1], correct: false, pick: x[2], from: [x[3]] })); quiz.correct = 0; showResult(0, 20, true); renderResultDetail(0, 20); });
  ok(await p.evaluate(() => document.querySelectorAll('#res-list .wrong-item').length === 5 && /\+15개 더/.test(document.getElementById('res-list').innerText)), '20개 틀리면 5개 + 나머지 개수'); await shot('3-choice-many');
  for (const w of [320, 820]) { await p.setViewportSize({ width: w, height: 800 }); const f = await fits('#res-list'); ok(!f, w + '폭에서 넘치지 않음 ' + f); } await p.setViewportSize({ width: 390, height: 844 });
  // 다른 방식(속도 인식·빈칸)은 예전 그대로
  await p.evaluate(() => { quiz.results = [{ word: 'w1', ko: '뜻', correct: false }]; showResult(0, 1, true); renderResultDetail(0, 1); });
  ok(/^틀린 단어 \(1개\)\s*w1\s*뜻$/.test((await list()).trim()), '고른 답이 없는 방식은 단어와 뜻만');
  // 뜻이 똑같은 단어(정답이 둘)는 보기로 안 나옴
  ok(await p.evaluate(() => { allWords = [['accept', '받아들이다'], ['embrace', '받아들이다'], ['vague', '모호한'], ['dense', '밀집한'], ['calm', '차분한'], ['brief', '짧은']]; choice.words = [allWords[0]]; choice.idx = 0; for (let i = 0; i < 40; i++) { renderChoice(); if ([...document.querySelectorAll('#choice-options button')].filter((b) => b.textContent === '받아들이다').length !== 1) return false; } return true; }), '뜻이 똑같은 단어는 보기에서 빠짐');
  ok(!p._errs.length, '4지선다 화면 오류 없음 ' + p._errs.join('|'));

  // 해금 시험 결과
  await p.goto(BASE + '/gate.html?stu=stu_1&name=x&set=core'); await p.waitForTimeout(2000);
  const base = { kind: 'full', week: 2, total: 150, passed: false, late: false, stale: false, unlocked: false, nowWeek: 2, stage: 'full', pending: 0 };
  const send = async (wrong, more) => { result = Object.assign({}, base, { correct: 150 - wrong.length, wrong }, more); await p.evaluate(() => sendAnswers({ id: 't1', answers: [] })); return (await p.innerText('#rv-card')).replace(/\s+/g, ' '); };
  const many = [...Array(40).keys()].map((i) => ['misunderstanding' + 'abcdefghij'[i % 10], '오해, 의견 차이, 잘못된 해석', '받아들이다, 수용하다, 환영하다', ['embrace']])
    .concat([['adapt', '적응하다', '채택하다, 입양하다', ['select', 'adopt']], ['contribute', '기여하다, 공헌하다, 원인이 되다', '~의 탓으로 돌리다', ['attribute']], ['dense', '밀집한', null], ['vague', '모호한', null]]);
  t = await send(many.slice(38));
  ok(/철자가 비슷한 단어와 헷갈렸을 수 있어요 두 단어를 나란히 적고 뜻을 번갈아 세 번 말해 보세요\. adapt 적응하다 내 답: ‘채택하다, 입양하다’ \(adopt의 뜻\) contribute .*그 밖에 틀린 단어 misunderstandingi .*\(embrace의 뜻\).*고르지 않은 단어 dense 밀집한 vague 모호한 다음 단계 보기/.test(t), '해금 시험: 비슷한 철자 → 나머지 → 안 고른 단어 ' + t); ok(await p.evaluate(() => { const e = document.querySelector('.gt-wrong'); return e.scrollHeight <= e.clientHeight + 1; }), '적게 틀리면 목록이 잘리지 않고 다 펼쳐짐'); await shot('4-gate');
  await send(many); ok(await p.evaluate(() => document.querySelectorAll('.gt-wrong > div').length === 44 && document.querySelector('.gt-wrong').clientHeight <= innerHeight * 0.5 + 1), '44개 틀려도 전부, 목록 안에서만 길어짐'); await shot('5-gate-many');
  for (const w of [320, 390, 820]) { await p.setViewportSize({ width: w, height: 800 }); const f = await fits('#rv-card'); ok(!f, '해금 시험 결과 ' + w + '폭에서 넘치지 않음 ' + f); } await p.setViewportSize({ width: 390, height: 844 });
  t = await send([['adapt', '적응하다'], ['vague', '모호한']]); ok(/공부하고 다시 도전해요\. adapt 적응하다 vague 모호한 다음 단계 보기$/.test(t), '옛 서버 답(고른 답 없음)도 예전처럼 ' + t);
  t = await send([['adapt', '적응하다'], ['vague', '모호한']], { late: true, correct: 0 }); ok(/시간이 지나서 채점되지 않았어요/.test(t) && !/내 답|헷갈/.test(t), '시간 넘긴 제출은 헷갈렸다고 안 함');
  t = await send([], { passed: true, stage: 'cum' }); ok(!(await p.$('.gt-wrong')) && /누적 복습만 남았어요/.test(t), '다 맞히면 목록 없음');
  ok(!p._errs.length, '해금 시험 화면 오류 없음 ' + p._errs.join('|'));
}

// ── 4지선다: 틀리면 힌트를 보고 한 번 더 고르기 (점수·기록은 첫 답만) ──
async function choiceRetrySuite() {
  console.log('\n## 4지선다에서 틀리면 다시 고르기');
  const p = await studentVocab({ settings: { appName: 'T' }, students: { stu_1: { id: 'stu_1', name: '가나다', password: 'abcd' } } }), calls = [];
  p.on('request', (r) => { if (/feedback|example/.test(new URL(r.url()).pathname) && !/\.js$/.test(r.url())) calls.push(r.url()); });
  await p.goto(BASE + '/vocab.html?stu=stu_1&name=x'); await p.waitForTimeout(2000);
  const W = [['adapt', '적응하다'], ['adopt', '채택하다, 입양하다'], ['vague', '모호한'], ['climate', '기후']];
  // 저장·XP는 부른 것만 적음(두 번째 답에서 또 부르면 잡힘)
  await p.evaluate(() => { window._log = []; DB.updateWeakWord = (s, w, k, c) => { _log.push('weak:' + w + ':' + c); }; DB.markCorrect = async (s, w) => { _log.push('mark:' + w); }; giveXP = (n) => { _log.push('xp:' + n); }; checkBadgesAfterQuiz = (r, sc, n) => { _log.push('badge:' + sc + ':' + n); }; launchConfetti = () => { _log.push('confetti'); }; });
  const start = (words, all) => p.evaluate((a) => { _log.length = 0; sessionStorage.clear(); currentMode = 'choice'; allWords = a.all; window._selectedWords = a.words; window._batchState = {}; window._pickerCount = a.words.length; goChoiceQuiz(); }, { words, all: all || W });
  const btn = (ko) => p.locator('#choice-options button').filter({ hasText: ko }).first();
  const tap = (ko) => btn(ko).click();
  const st = () => p.evaluate(() => ({ fb: document.getElementById('choice-fb').style.display === 'none' ? '' : document.getElementById('choice-fb').textContent.replace(/\u00a0/g, ' '), off: [...document.querySelectorAll('#choice-options button')].filter((b) => b.disabled).length,
    green: [...document.querySelectorAll('#choice-options button')].filter((b) => /grn/.test(b.style.background)).length, red: [...document.querySelectorAll('#choice-options button')].filter((b) => /red/.test(b.style.background)).length,
    idx: choice.idx, c: choice.correct, w: choice.wrong, combo: choice.combo, n: choice.results.length, log: _log.join(' '), score: document.getElementById('choice-score').textContent }));
  const spots = () => p.evaluate(() => JSON.stringify([...document.querySelectorAll('#choice-options button, #choice-word, #choice-bm-btn')].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top + scrollY, r.width].map(Math.round); })));

  // 틀림 → 힌트 → 맞힘 (마지막 문제)
  await start([W[0]]); let before = await spots(); await tap('채택하다'); let s = await st();
  ok(s.fb === '그건 adopt의 뜻이에요. 다시 골라 보세요.' && s.off === 1 && s.red === 1 && s.green === 0, '틀리면 힌트만, 정답은 안 보여 주고 고른 것만 잠김 ' + JSON.stringify(s));
  ok(await spots() === before, '힌트가 나와도 보기·단어·북마크 자리가 그대로');
  ok(s.w === 1 && s.n === 1 && s.score === '✓0 ✗1' && s.log === 'weak:adapt:false xp:2', '첫 답에서 오답으로 기록 ' + s.log);
  await p.waitForTimeout(2200); s = await st(); ok(s.idx === 0 && s.off === 1, '고를 때까지 넘어가지 않고 기다림');
  await tap('적응하다'); s = await st();
  ok(/^맞아요/.test(s.fb) && s.green === 1 && s.off === 4 && s.c === 0 && s.w === 1 && s.combo === 0 && s.n === 1 && s.log === 'weak:adapt:false xp:2', '두 번째에 맞혀도 점수·콤보·XP·저장 그대로 ' + JSON.stringify(s));
  await p.waitForSelector('#view-result', { state: 'visible' }); s = await st();
  ok(/badge:0:1$/.test(s.log) && !/confetti/.test(s.log) && await p.evaluate(() => quiz.correct === 0 && quiz.results.length === 1 && quiz.results[0].pick === '채택하다, 입양하다' && quiz.results[0].from[0] === 'adopt' && !+sessionStorage.getItem('mission_quiz_' + new Date().toISOString().slice(0, 10))), '마지막 문제: 0점, 100점 축하·미션 없음, 첫 오답이 결과에 남음 ' + s.log);
  // 두 번 다 틀림
  await start([W[0], W[2]]); let first = await p.innerText('#choice-word'), right = W.find((x) => x[0] === first)[1], wrong = W.filter((x) => x[0] !== first);
  await tap(wrong[0][1]); await p.waitForTimeout(400); await tap(wrong[1][1]); s = await st();
  ok(s.fb === '그건 ' + wrong[1][0] + '의 뜻이에요. 정답은 초록색이에요.' && s.green === 1 && s.red === 2 && s.off === 4 && s.w === 1 && s.n === 1, '또 틀리면 정답 표시, 오답은 한 번만 셈 ' + JSON.stringify(s));
  await p.waitForFunction(() => choice.idx === 1); s = await st(); ok(!s.fb && s.off === 0 && s.green + s.red === 0, '다음 문제는 깨끗한 상태');
  // 연달아 빠르게 누르기
  await p.evaluate(() => { const b = [...document.querySelectorAll('#choice-options button')], k = choice.currentAnswerIdx, w = b.filter((x, i) => i !== k); w[0].click(); w[0].click(); w[1].click(); b[k].click(); }); s = await st();
  ok(s.w === 2 && s.n === 2 && s.off === 1 && /다시 골라/.test(s.fb), '한꺼번에 여러 번 눌러도 첫 답만 받고 힌트가 남음 ' + JSON.stringify(s));
  // 다시 고르는 중에 나갔다 새로 시작, 답한 직후 나가기
  await p.evaluate(() => backToSet()); await p.waitForTimeout(300); await start([W[0]]); s = await st(); ok(!s.fb && s.off === 0 && s.idx === 0 && s.n === 0 && s.w === 0, '나갔다가 다시 시작하면 처음 상태');
  await tap('적응하다'); await p.evaluate(() => backToSet()); await p.waitForTimeout(900); ok(await p.isVisible('#view-set') && !(await p.isVisible('#view-result')), '마지막 답 직후 그만두면 결과 화면이 튀어나오지 않음');
  await start([W[0]]); await tap('적응하다'); await start([W[0], W[2]]); await p.waitForTimeout(900); s = await st(); ok(s.idx === 0 && s.n === 0, '답한 직후 새로 시작해도 첫 문제를 건너뛰지 않음');
  // 한 번에 맞히면 예전 그대로
  await start([W[0]]); await tap('적응하다'); s = await st(); ok(!s.fb && s.c === 1 && s.green === 1 && s.off === 4 && s.log === 'weak:adapt:true mark:adapt xp:3', '한 번에 맞히면 힌트 없이 예전처럼 ' + s.log);
  await p.waitForSelector('#view-result', { state: 'visible' }); ok(/confetti badge:100:1/.test((await st()).log), '100점 축하는 그대로');
  // 보기가 모자란 작은 단어장, 태그가 든 내 단어
  await start([W[0]], [W[0]]); await tap('알 수 없음'); s = await st(); ok(s.fb === '그 뜻이 아니에요. 다시 골라 보세요.', '모르는 보기는 단어 이름 없이 안내 ' + s.fb);
  await start([W[0]], [W[0], ['<b>x</b>', '가짜']]); await tap('가짜'); ok((await st()).fb === '그건 <b>x</b>의 뜻이에요. 다시 골라 보세요.' && !(await p.$('#choice-fb b')), '단어 글자는 태그로 해석하지 않음');
  ok(!calls.length, 'AI를 안 부름 ' + calls.join());

  // 화면 크기별: 긴 뜻·긴 단어에서도 안 잘리고, 힌트가 단어·북마크와 겹치지 않고, 스크롤 없이 보임
  const L = [['characteristic', '특징적인, 독특한, 특성, 특징을 나타내는 것'], ['misunderstanding', '오해, 의견 차이, 잘못된 해석에서 생긴 다툼'], ['contribute', '기여하다, 공헌하다, 원인이 되다, 기부하다'], ['take ~ for granted', '~을 당연하게 여기다, 고마운 줄 모르다']];
  const shot = async (n) => { if (process.env.SHOT_DIR) await p.screenshot({ path: path.join(process.env.SHOT_DIR, 'retry-' + n + '.png') }); };
  for (const [tag, w, h] of [['small', 320, 568], ['phone', 390, 844], ['ipad', 820, 1180]]) for (const th of ['light', 'dark']) {
    await p.setViewportSize({ width: w, height: h }); await p.evaluate((t) => document.documentElement.setAttribute('data-theme', t), th);
    for (const [set, D, bad, bad2] of [['short', W, '채택하다', '기후'], ['long', L, '오해', '당연하게']]) {
      await start([D[0]], D); await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(150); const id = `${tag}-${th}-${set}-`; await shot(id + '1'); before = await spots(); await tap(bad); await p.waitForTimeout(250); await shot(id + '2');
      const f = await p.evaluate(() => { const b = document.getElementById('choice-fb'), r = b.getBoundingClientRect(), o = [], hit = (e) => { const q = e.getBoundingClientRect(); return q.left < r.right && r.left < q.right && q.top < r.bottom && r.top < q.bottom; }, g = document.createRange(); g.selectNodeContents(b); const t = g.getBoundingClientRect();
        if (t.top < r.top - 1 || t.bottom > r.bottom + 1 || t.left < r.left - 1 || t.right > r.right + 1) o.push('글 잘림'); if (hit(document.getElementById('choice-bm-btn'))) o.push('북마크와 겹침'); const m = document.getElementById('choice-bm-btn').getBoundingClientRect(); if (Math.abs((m.top + m.bottom) - (r.top + r.bottom)) > 4) o.push('북마크와 높이 어긋남'); g.selectNodeContents(document.getElementById('choice-word')); if (g.getBoundingClientRect().top < r.bottom) o.push('단어와 겹침'); if (r.top < 0 || r.bottom > innerHeight) o.push('화면 밖'); if (document.documentElement.scrollWidth > innerWidth) o.push('가로 넘침'); return o.join(); });
      ok(!f && await spots() === before, `${tag} ${th} ${set}: 힌트가 안 잘리고 자리 그대로 ${f}`);
      await p.waitForTimeout(150); await tap(set === 'short' ? '적응하다' : '특징적인'); await p.waitForTimeout(250); await shot(id + '3');
      await start([D[0]], D); await tap(bad); await p.waitForTimeout(400); await tap(bad2); await p.waitForTimeout(250); await shot(id + '4');
    } }
  ok(!p._errs.length, '화면 오류 없음 ' + p._errs.join('|'));
}

(async () => {
  if (!SDK || !fs.existsSync(path.join(SDK, 'firebase-app.js'))) { console.error('FIREBASE_SDK_DIR 없음 (tests/run.sh로 실행하세요)'); process.exit(2); }
  browser = await chromium.launch();
  try {
    const all = { security: securitySuite, bookmark: bookmarkSuite, sticker: stickerSuite, chart: chartSuite, sw: swSuite, srs: srsSuite, mail: mailSuite, listening: listeningSuite,
      vocabListen: vocabListenSuite, audioLock: audioLockSuite, listeningServer: listeningServerSuite, roster: rosterSuite, lockedWeeks: lockedWeeksSuite, gateTeacher: gateTeacherSuite,
      uiPolish: uiPolishSuite, photo: photoWordsSuite, example: wordExampleSuite, feedback: feedbackSuite, pick: pickSuite, retry: choiceRetrySuite };
    const only = (process.env.ONLY || '').split(',').filter(Boolean), names = Object.keys(all).filter((n) => !only.length || only.includes(n));
    if (!names.length) throw new Error('ONLY에 맞는 묶음 없음: ' + process.env.ONLY);
    for (const n of names) await all[n]();
  } catch (e) {
    fail++; console.log('FAIL 실행 중 오류: ' + (e && e.stack || e));
  }
  await browser.close();
  console.log(`\n실동작 검사: ${pass}개 통과 / ${fail}개 실패`);
  process.exit(fail ? 1 : 0);
})();
