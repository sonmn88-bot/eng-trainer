// 단어 불러오기 + 주차 해금 시험 (단어 잠금 서버 eng-trainer-words)
// API가 비어 있으면 예전처럼 data/words/ 파일을 씀 (서버 배포 전).
// API를 채우면 잠금 세트(core)는 서버에서 '열린 주차까지만' 받음. 로그인 없으면 서버가 단어를 주지 않음(401).
(function () {
  var API_URL = 'https://eng-trainer-words.sonmn88.workers.dev'; // 단어 잠금 서버 주소 (Worker 배포 후 채움: https://eng-trainer-words.<계정>.workers.dev)
  var API = ('WORDS_API_OVERRIDE' in window) ? window.WORDS_API_OVERRIDE : API_URL; // 검사에서는 ''로 파일 사용
  var LOCKED = { core: { file: 'core-essential.js', varName: 'WM_CORE' } };
  var info = {}; // setId → { upTo }
  var loading = {};

  function script(src) {
    return new Promise(function (res, rej) {
      var sc = document.createElement('script'); sc.src = src; sc.onload = res; sc.onerror = rej;
      document.head.appendChild(sc);
    });
  }
  async function headers(json) {
    var h = {};
    if (json) h['Content-Type'] = 'application/json';
    // db.js가 const DB로 선언해 window.DB에는 없음 → typeof로 확인 (window.DB로 보면 토큰을 영영 안 보냄)
    var tok = (typeof DB !== 'undefined' && DB.idToken) ? await DB.idToken() : null;
    if (tok) h.Authorization = 'Bearer ' + tok;
    return h;
  }
  async function call(method, path, body) {
    var r = await fetch(API + path, { method: method, headers: await headers(!!body), body: body ? JSON.stringify(body) : undefined });
    var j = null; try { j = await r.json(); } catch (e) {}
    if (!r.ok) { var err = new Error((j && j.error) || ('HTTP ' + r.status)); err.status = r.status; err.data = j; throw err; }
    return j;
  }

  var Words = {
    enabled: function () { return !!API; },
    isLocked: function (setId) { return !!(API && LOCKED[setId]); },
    info: info,
    // 세트 단어 배열 (window[varName]에도 넣음)
    load: function (setId, file, varName) {
      var cfg = LOCKED[setId] || { file: file, varName: varName };
      if (window[cfg.varName]) return Promise.resolve(window[cfg.varName]);
      if (loading[setId]) return loading[setId];
      loading[setId] = (async function () {
        if (API && LOCKED[setId]) {
          var j = await call('GET', '/words?set=' + encodeURIComponent(setId));
          info[setId] = { upTo: j.upTo };
          window[cfg.varName] = j.words;
        } else {
          await script('data/words/' + cfg.file);
        }
        return window[cfg.varName] || [];
      })();
      loading[setId].catch(function () { delete loading[setId]; });
      return loading[setId];
    },
    // 해금 시험 (학생)
    state: function (setId) { return call('GET', '/state?set=' + encodeURIComponent(setId || 'core')); },
    start: function (setId, kind) { return call('POST', '/start', { set: setId || 'core', kind: kind }); },
    submit: function (id, answers) { return call('POST', '/submit', { id: id, answers: answers }); },
    // 선생님
    adminGates: function (setId) { return call('GET', '/admin/gates?set=' + encodeURIComponent(setId || 'core')); },
    adminGate: function (data) { return call('POST', '/admin/gate', data); },
  };
  window.Words = Words;
})();
