// 고르기 시험(4지선다·해금 시험)에서 틀린 답 풀이: 고른 뜻이 어떤 단어의 뜻인지 보여 주고, 철자가 비슷한 단어의 뜻을 고른 것을 맨 앞에 모음
// AI를 부르지 않음(고른 보기가 어느 단어의 뜻인지 이미 앎). 찍어서 틀린 것도 섞이므로 "헷갈렸을 수 있어요"까지만 말할 것
// 철자 비교(dist·alike)는 단어 서버(workers/words/src/feedback.js)도 같이 씀. 뜻 비교는 shared/ko-fit.js가 먼저 있어야 함
(function (g) {
  // 두 단어의 철자가 얼마나 다른지 (한 글자 바뀜·빠짐·자리 바뀜 = 1)
  function dist(a, b) {
    var d = Array.from({ length: a.length + 1 }, function (_, i) { return [i]; });
    for (var j = 1; j <= b.length; j++) d[0][j] = j;
    for (var i = 1; i <= a.length; i++) for (j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
    return d[a.length][b.length];
  }
  function alike(a, b) { var n = Math.max(a.length, b.length); return a !== b && Math.abs(a.length - b.length) <= 0.34 * n && dist(a, b) / n <= 0.34; }
  // 뜻이 서로 겹치는 단어(economic·economical 등)는 헷갈린 것이 아니라 비슷한 뜻이라 뺌
  function overlap(a, b) {
    var k = function (s) { return g.KoFit.stems(s).filter(function (x) { return x.length >= 2; }); }, right = k(b);
    return k(a).some(function (x) { return right.indexOf(x) >= 0; });
  }
  function mixed(r, en) { en = String(en).toLowerCase(); var w = r.word.toLowerCase(); return /^[a-z-]+$/.test(en) && /^[a-z-]+$/.test(w) && alike(en, w) && !overlap(r.pick, r.ko); }

  // rows: [{word, ko, pick, from}]  pick = 고른 뜻(안 골랐으면 null, 모르면 없음), from = 그 뜻을 가진 영어 단어들
  // → [{title, tip, rows}] 빈 묶음은 빼고, rows의 from은 보여 줄 단어 하나
  function groups(rows) {
    var mix = [], rest = [], none = [];
    rows.forEach(function (r) {
      if (r.pick === null) { none.push(r); return; }
      var from = r.pick ? r.from || [] : [], hit = from.filter(function (en) { return mixed(r, en); })[0];
      (hit ? mix : rest).push({ word: r.word, ko: r.ko, pick: r.pick, from: hit || from[0] });
    });
    return [{ key: 'mix', title: '철자가 비슷한 단어와 헷갈렸을 수 있어요', tip: '두 단어를 나란히 적고 뜻을 번갈아 세 번 말해 보세요.', rows: mix },
      { key: 'rest', title: mix.length || none.length ? '그 밖에 틀린 단어' : '', rows: rest },
      { key: 'none', title: '고르지 않은 단어', rows: none }].filter(function (x) { return x.rows.length; });
  }
  // 고른 답 한 줄: ‘채택하다’ (adopt의 뜻). '뜻)'만 다음 줄로 떨어지지 않게 붙임 빈칸(\u00a0)
  function text(r) { var f = Array.isArray(r.from) ? r.from[0] : r.from; return r.pick ? '‘' + r.pick + '’' + (f ? ' (' + f + '의\u00a0뜻)' : '') : ''; }
  g.PickNote = { dist: dist, alike: alike, groups: groups, text: text };
})(typeof globalThis !== 'undefined' ? globalThis : window);
