// 예문 해석에 학생이 적은 뜻이 나오는지 (뜻이 여러 개면 하나라도). 화면(vocab.html)과 단어 서버(workers/words)가 같이 씀
// 예: fits('그는 경기 중에 화를 참지 못했다.', '화, 성질') → true / fits('곰 한 마리가 나타났다.', '참다, 견디다') → false
// 확실할 때만 true: 같은 뜻을 다른 말로 옮긴 해석은 false가 될 수 있음 (그때는 AI 예문을 새로 만듦)
(function (g) {
  var END = /(시키다|당하다|스럽다|스러운|스럽게|하다|되다|하는|되는|한|된|하게|적인|적으로|적|의|로운|롭다|로이|로|은|는|을|를|이|가|에|다|게|운|인)$/;
  function stems(ko) {
    return String(ko || '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').split(/[,;\/·|]/).map(function (s) {
      s = s.replace(/[^가-힣0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
      var t = s.replace(END, '');
      return (t.length >= 2 ? t : s.length >= 2 ? s : t).replace(/\s/g, '');
    }).filter(Boolean);
  }
  function fits(exKo, ko) {
    var txt = String(exKo || ''), flat = txt.replace(/\s/g, '');
    return stems(ko).some(function (t) {
      if (t.length >= 2) return flat.indexOf(t) >= 0;
      // 한 글자 뜻(곰·둑·화)은 낱말로 떨어져 있을 때만
      return new RegExp('(^|[^가-힣])' + t + '(이|가|은|는|을|를|의|에|에서|로|으로|과|와|도|들|들이|들은|들을)?(?=[^가-힣]|$)').test(txt);
    });
  }
  g.KoFit = { fits: fits, stems: stems };
})(typeof globalThis !== 'undefined' ? globalThis : window);
