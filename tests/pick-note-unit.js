// 고르기 시험 오답 풀이 검사 (화면 없이): shared/pick-note.js + 해금 시험 결과 목록(gate.html wrongHtml)
const fs = require('fs'), path = require('path');
require('../shared/ko-fit.js'); require('../shared/pick-note.js');
const P0 = globalThis.PickNote, P = Object.assign({}, P0, { text: (r) => P0.text(r).replace(/\u00a0/g, ' ') });
let fail = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { fail++; console.log('  FAIL', m); } };
const keys = (g) => g.map((x) => x.key + ':' + x.rows.map((r) => r.word + (r.from ? '=' + r.from : '')).join('+')).join(' ');

ok([['adapt', 'adopt'], ['affect', 'effect'], ['quiet', 'quite'], ['principal', 'principle']].every(([a, b]) => P.alike(a, b)) && ![['adapt', 'vague'], ['bear', 'climate'], ['adapt', 'adapt']].some(([a, b]) => P.alike(a, b)), '철자가 비슷한 짝');
const R = [{ word: 'vague', ko: '모호한', pick: '기후', from: ['climate'] }, { word: 'adapt', ko: '적응하다', pick: '채택하다', from: ['select', 'Adopt'] }, { word: 'dense', ko: '밀집한', pick: null }, { word: 'economic', ko: '경제의', pick: '경제적인', from: ['economical'] }];
let g = P.groups(R);
ok(keys(g) === 'mix:adapt=Adopt rest:vague=climate+economic=economical none:dense', '비슷한 철자가 맨 앞, 뜻이 겹치면 헷갈림으로 안 봄, 안 고른 것은 따로 ' + keys(g));
ok(/수 있어요$/.test(g[0].title) && g[0].tip && g[1].title === '그 밖에 틀린 단어' && !g[1].tip, '단정하지 않는 말');
ok(P.text(g[0].rows[0]) === '‘채택하다’ (Adopt의 뜻)' && P.text(R[1]) === '‘채택하다’ (select의 뜻)' && P.text({ pick: '채택하다' }) === '‘채택하다’' && P.text({ pick: null }) === '' && P.text({}) === '', '고른 답 한 줄');
ok(keys(P.groups([R[0]])) === 'rest:vague=climate' && P.groups([R[0]])[0].title === '', '한 묶음뿐이면 제목 없음');
g = P.groups([{ word: 'dense', ko: '밀집한' }]); ok(g.length === 1 && g[0].key === 'rest' && !g[0].title && !g[0].rows[0].pick, '고른 답을 모르면(다른 시험 방식·옛 서버) 예전처럼 단어와 뜻만');
ok(P.groups([]).length === 0, '틀린 것이 없으면 빈 목록');
ok(keys(P.groups([{ word: 'tend to', ko: '~하는 경향이 있다', pick: '확장하다', from: ['extend'] }])) === 'rest:tend to=extend', '숙어는 철자를 비교하지 않음');
ok(P0.text(R[1]).endsWith('의\u00a0뜻)'), "'뜻)'만 줄이 바뀌지 않음");

// 해금 시험 결과 목록
const html = fs.readFileSync(path.join(__dirname, '../gate.html'), 'utf8');
const src = /function esc\(x\)[^\n]*\n/.exec(html)[0] + /function wrongHtml[\s\S]*?\n}\n/.exec(html)[0];
const wrongHtml = new Function('PickNote', src + 'return wrongHtml;')(P);
const plain = wrongHtml([['adapt', '적응하다'], ['vague', '모호한']]);
ok(plain === '<div><b>adapt</b><span>적응하다</span></div><div><b>vague</b><span>모호한</span></div>', '옛 서버·시간 넘긴 제출이면 예전 목록과 똑같음 ' + plain);
const full = wrongHtml([['vague', '모호한', '기후', ['climate']], ['adapt', '적응하다', '채택하다 <b>', ['adopt']], ['dense', '밀집한', null], ['calm', '차분한', '빠른', []]]);
ok(full.indexOf('adapt') < full.indexOf('vague') && full.indexOf('vague') < full.indexOf('dense') && /내 답: ‘채택하다 &lt;b&gt;’ \(adopt의 뜻\)/.test(full) && /내 답: ‘빠른’<\/small>/.test(full) && (full.match(/내 답/g) || []).length === 3, '묶음 순서·태그는 글자로·안 고른 것은 내 답 없음');

console.log(fail ? `pick-note-unit: ${fail}개 실패` : `pick-note-unit: ${n}개 통과`);
process.exit(fail ? 1 : 0);
