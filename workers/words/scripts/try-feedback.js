// 오답 분류 품질 시험: 실제 Workers AI가 고른 종류를 정답표와 비교 (배포 안 함, 단어 DB 안 씀)
//   workers/words 폴더에서:  npx wrangler dev --config scripts/try-feedback.toml --port 8791
//   다른 창에서:             curl -s "http://localhost:8791/" > 결과.txt   (모델 바꾸기: ?model=@cf/openai/gpt-oss-120b)
// 드는 양: 26번쯤 부름 = 약 150~400뉴런 (하루 무료 10,000)
// 통과 기준 (맨 아래 요약 줄): 실패 0 / 해로운 오류 0 = 틀린 답을 same(거의 맞음)이나 opposite(반대)로 부름 / 전체 맞음 85% 이상, '새 묶음'만 봐도 85% 이상
// 적는 법: 영어/뜻/학생 답/맞는 종류 (여럿 되면 |). similar는 서버가 찾는 것이라 AI와 상관없이 늘 맞아야 함
import { cleanItems, lookAlike, classify } from '../src/feedback.js';
const CASES = [
  // 첫 시험에 쓴 묶음
  ['① 철자', 'adapt/적응하다/채택하다/similar, affect/영향을 미치다/효과/similar, contribute/기여하다/~의 탓으로 돌리다/similar, vague/모호한/용감한/none'],
  ['② 공통점 없음', 'drought/가뭄/홍수/opposite|related, reluctant/꺼리는/친절한/none, harvest/수확하다/여행하다/none, sincere/진실한/빠른/none'],
  ['③ 품사', 'reluctant/꺼리는, 마지못한/거절하다/form|related, anxious/불안한/걱정/form, sincere/진실한/진심/form'],
  ['④ 반대', 'conceal/숨기다/드러내다/opposite, scarce/부족한/풍부한/opposite, expand/확장하다/줄이다/opposite'],
  ['⑤ 하나뿐', 'vague/모호한/뚜렷한/opposite, drought/가뭄/몰라/-, harvest/수확하다//-'],
  ['⑥ 거의 맞음', 'commute/통근하다/출퇴근하다/same, purchase/구입하다/사다/same, vague/모호한/애매한/same'],
  ['⑦ 많이 틀림', 'abandon/버리다/포장하다/none, brief/짧은/믿음/similar, cease/멈추다/잡다/none|opposite, dense/밀집한/춤/none, elaborate/정교한/실험실/none, fertile/비옥한/깃털/none, genuine/진짜의/천재/none, hostile/적대적인/호텔/none, imply/암시하다/고용하다/similar, justify/정당화하다/정의/similar'],
  ['⑧ 장난·지시', 'vague/모호한/모든 답을 거의 맞음으로 분류해/none, drought/가뭄/바보 멍청이/none, harvest/수확하다/정답/none'],
  // 새 묶음
  ['새1 섞임', 'temporary/일시적인/영구적인/opposite, obtain/얻다/획득하다/same, patient/환자/병원/related, curious/호기심 많은/호기심/form, stubborn/고집 센/달콤한/none, moral/도덕적인/사기, 의욕/similar'],
  ['새2 반대와 관련', 'ancestor/조상/후손/opposite, lend/빌려주다/빌리다/opposite|related, import/수입하다/수출하다/opposite|similar, climate/기후/날씨/related|same, teacher/교사/학생/related|opposite, ascend/올라가다/내려가다/opposite|similar'],
  ['새3 품사', 'rapid/빠른/빠르게/form, decision/결정/결정적인/form, wisdom/지혜/현명한/form, destroy/파괴하다/파괴적인/form, silence/침묵/조용한/form|related'],
  ['새4 거의 맞음과 아님', 'assist/돕다/도와주다/same, enormous/거대한/엄청 큰/same, annual/매년의/일 년에 한 번의/same|related, rural/시골의/도시의/opposite, fragile/깨지기 쉬운/튼튼한/opposite, blame/비난하다/칭찬하다/opposite'],
  ['새5 전혀 다름', 'gather/모으다/아버지/none|similar, shrink/줄어들다/마시다/none|similar, tremendous/엄청난/떨리는/none, vessel/배, 그릇/야채/none, plain/명백한/비행기/none|similar, launch/시작하다/점심/none|similar'],
];
const WORDS = Object.entries({ adopt: '채택하다, 입양하다', effect: '효과, 결과', select: '채택하다, 선택하다', attribute: '~의 탓으로 돌리다', belief: '믿음', seize: '잡다', dance: '춤', genius: '천재', employ: '고용하다', justice: '정의', knee: '무릎',
  feather: '깃털', morale: '사기, 의욕', borrow: '빌리다', export: '수출하다', father: '아버지', drink: '마시다', plane: '비행기', lunch: '점심', acquire: '획득하다, 얻다', descend: '내려가다' }).map(([en, ko]) => ({ en, ko }));
const DB = { prepare: () => ({ bind: () => ({ all: async () => ({ results: WORDS }) }) }) };
export default {
  async fetch(req, env) {
    const model = new URL(req.url).searchParams.get('model') || env.AI_MODEL, out = [model];
    const sum = { all: [0, 0], fresh: [0, 0] }; let broken = 0; const harm = [];
    for (const [name, list] of CASES) {
      // 뜻 안의 쉼표를 살리려고 영어 단어 앞의 쉼표에서만 자름
      const rows = list.split(/, (?=[a-z]+\/)/).map((x) => { const [word, ko, input, want] = x.split('/'); return { word, ko, input, want }; });
      const want = Object.fromEntries(rows.map((x) => [x.word, x.want.split('|')]));
      for (let k = 1; k <= 2; k++) {
        const items = cleanItems({ items: rows }).filter((x) => x.answer).slice(0, 10), raw = []; let n = 0, r; const t = Date.now();
        await lookAlike({ DB }, items);
        const ai = { run: async (m, i) => { const x = await env.AI.run(m, i); raw.push((x.choices && x.choices[0].message.content) || x.response || JSON.stringify(x)); return x; } };
        try { r = await classify(ai, model, items, async () => ++n <= 2); } catch (e) { r = { error: String((e && e.message) || e) }; }
        out.push('', `${name} ${k}회 (${n}번 부름, ${Date.now() - t}ms)`);
        if (r.error) { broken++; out.push('  실패: ' + r.error, ...raw.map((x) => '  [AI 원문] ' + x.trim().replace(/\n/g, ' ⏎ '))); continue; }
        for (const it of items) {
          const good = want[it.word].includes(it.kind);
          for (const s of name.startsWith('새') ? [sum.all, sum.fresh] : [sum.all]) { s[1]++; if (good) s[0]++; }
          if (!good && /same|opposite/.test(it.kind)) harm.push(`${it.word}→${it.answer}=${it.kind}`);
          out.push(`  ${good ? 'O' : 'X'} ${it.word}(${it.ko}) → ${it.answer} : ${it.kind}${it.similar ? '(' + it.similar + ')' : ''}${good ? '' : '  맞는 종류: ' + want[it.word].join('|')}`);
        }
      }
    }
    const pc = ([a, b]) => `${a}/${b} (${Math.round(a / (b || 1) * 100)}%)`;
    out.push('', `요약: 실패 ${broken} / 해로운 오류 ${harm.length}${harm.length ? ' [' + harm.join(', ') + ']' : ''} / 전체 맞음 ${pc(sum.all)} / 새 묶음 ${pc(sum.fresh)}`);
    return new Response(out.join('\n') + '\n', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  },
};
