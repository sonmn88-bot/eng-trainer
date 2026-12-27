// 사진 단어 고르기 검사 (화면·브라우저 없이): 글자 읽기 결과 → 단어 목록
const fs = require('fs'), path = require('path');
const P = require('../shared/photo-words.js');
const D = P.parseDict(fs.readFileSync(path.join(__dirname, '../vendor/dict/enko.txt'), 'utf8'));
let fail = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { fail++; console.log('  FAIL', m); } };
const res = (text) => ({ lines: text.trim().split('\n').map((l) => ({ words: l.trim().split(/\s+/).map((t) => ({ t, p: 0.99 })) })) });
const run = (text) => { const r = P.pick(res(text), D); return { list: r.list, w: r.words.filter((x) => !x.easy).map((x) => x.word), all: r.words }; };

ok(D.size > 40000 && D.get('hibernate').ko === '동면하다', '기본 사전 ' + D.size);
let r = run('DAY 08\n1\nstumble v.\n0|碎对; 0碎\n2 reluctantly ad.\ncurb n. 対C\n3 look forward to\n~旦星\nfire station\nOL Ct\n10|3');
ok(r.list && r.w.join() === 'stumble,reluctantly,curb,look forward to,fire station', '단어장: 번호·품사·한글 부스러기 빼고 숙어는 하나로 ' + r.w);
r = run('fibre o\nThe students had to learn about fibre before the final test began.\ncognitive x|率g!\nThe students had to learn about cognitive before the final test began.\nbeard g\nThe students had to learn about beard before the final test began.');
ok(r.list && r.all.filter((x) => x.main).map((x) => x.word).join() === 'fibre,cognitive,beard', '예문이 붙은 단어장: 표제어만 ' + r.w);
r = run('Although most people believe that intuition is unreliable, researchers\nhave discovered that experienced professionals often make aban-\ndoned judgments. Firefighters in Mexico can sense that a building is about\nto collapse.');
ok(!r.list && ['intuition', 'unreliable', 'researcher', 'discover', 'collapse'].every((w) => r.w.includes(w)), '지문: 원형으로 ' + r.w);
ok(r.w.includes('abandoned') && !r.w.includes('doned') && !r.w.includes('mexico') && !r.w.includes('that'), '지문: 줄 끝에서 잘린 말 잇기, 고유명사·쉬운 말 빼기');
r = run('avenve\nresilient\nkettle');
ok(r.all[0].word === 'avenue' && r.all[0].raw === 'avenve', '한 글자 잘못 읽으면 고치고 표시 ' + JSON.stringify(r.all[0]));
r = run('coomopolitan\nkettle\nwhisker');
ok(r.all[0].word === 'coomopolitan' && r.all[0].sure === false, '사전에 없으면 확인 표시');
ok(run('旦星 0碎\n10 3').all.length === 0, '영어가 없으면 빈 목록');
console.log(`사진 단어 고르기 검사: ${n}개 중 ${n - fail}개 통과`);
process.exit(fail ? 1 : 0);
