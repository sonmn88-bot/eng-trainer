// 단어 불러오기 + 주차 해금 시험 (단어 잠금 서버 eng-trainer-words)
// API가 비어 있으면 예전처럼 data/words/ 파일을 씀 (검사용. 이 파일들은 공개 저장소에 없음).
// API를 채우면 단어장·예문은 모두 서버에서 받음(저작권). 로그인 안 하면 서버가 401.
// 주차 잠금(LOCKED): 수능 핵심 필수·워드마스터·EBS 어휘. 학생·단어장마다 진도 따로, 주차 = 단어장 원래 Day.
// SERVER = 잠금 없이 로그인만 하면 전부(지금은 없음). personal(선생님 수집본)은 파일 그대로.
(function () {
  var API_URL = 'https://eng-trainer-words.sonmn88.workers.dev'; // 단어 잠금 서버 주소 (Worker 배포 후 채움: https://eng-trainer-words.<계정>.workers.dev)
  var API = ('WORDS_API_OVERRIDE' in window) ? window.WORDS_API_OVERRIDE : API_URL; // 검사에서는 ''로 파일 사용
  var LOCKED = { core: { file: 'core-essential.js', varName: 'WM_CORE' }, 'wm-basic': 1, 'wm-hyper': 1, 'wm-suneung': 1, 'wm-edu': 1, 'ebs-intro': 1, 'ebs-basic': 1, 'ebs-adv': 1 };
  var SERVER = {};
  // 예문·연상법·혼동 단어쌍: 이름 → 파일 (이 순서대로 합침. 뒤 것이 앞 것을 덮음 = 예전 파일 순서)
  var DATA = [['mnemonics', 'mnemonics.js', 'MNEMONICS'], ['examples', 'examples.js', 'EXAMPLES'], ['examples-extra', 'examples-extra.js', 'EXAMPLES'],
    ['ebs-examples-intro', 'ebs-examples-intro.js', 'EXAMPLES'], ['ebs-examples-basic', 'ebs-examples-basic.js', 'EXAMPLES'], ['confuse-pairs', 'confuse-pairs.js', 'CONFUSE_PAIRS']];
  var extras = null;
  var info = {}; // setId → { upTo, weeks }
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
  async function call(method, path, body, ms) {
    // ms: 그 시간 안에 답이 없으면 끊고 오류(err.timeout) — 단어장 불러오기가 끝없이 도는 것 방지
    var ctl = (ms && typeof AbortController !== 'undefined') ? new AbortController() : null;
    var tm = ctl ? setTimeout(function () { ctl.abort(); }, ms) : null;
    var r;
    try {
      r = await fetch(API + path, { method: method, headers: await headers(!!body), body: body ? JSON.stringify(body) : undefined, signal: ctl ? ctl.signal : undefined });
    } catch (e) {
      if (e && e.name === 'AbortError') { var te = new Error('timeout'); te.timeout = true; throw te; }
      throw e;
    } finally { if (tm) clearTimeout(tm); }
    var j = null; try { j = await r.json(); } catch (e) {}
    if (!r.ok) { var err = new Error((j && j.error) || ('HTTP ' + r.status)); err.status = r.status; err.data = j; throw err; }
    return j;
  }

  var Words = {
    enabled: function () { return !!API; },
    isLocked: function (setId) { return !!(API && LOCKED[setId]); },
    isServer: function (setId) { return !!(API && (LOCKED[setId] || SERVER[setId])); },
    info: info,
    // 세트 단어 배열 (window[varName]에도 넣음)
    load: function (setId, file, varName) {
      var cfg = (LOCKED[setId] && LOCKED[setId].file) ? LOCKED[setId] : { file: file, varName: varName };
      if (window[cfg.varName]) return Promise.resolve(window[cfg.varName]);
      if (loading[setId]) return loading[setId];
      loading[setId] = (async function () {
        if (API && (LOCKED[setId] || SERVER[setId])) {
          var j = await call('GET', '/words?set=' + encodeURIComponent(setId), null, 15000);
          info[setId] = { upTo: j.upTo, weeks: j.weeks };
          window[cfg.varName] = j.words;
        } else {
          await script('data/words/' + cfg.file);
        }
        return window[cfg.varName] || [];
      })();
      loading[setId].catch(function () { delete loading[setId]; });
      return loading[setId];
    },
    // 예문·연상법·혼동 단어쌍 (한 번만). 서버에서 못 받으면(손님 등) 없는 채로 진행
    loadExtras: function () {
      if (extras) return extras;
      var failed = false;
      extras = DATA.reduce(function (chain, d) {
        return chain.then(async function () {
          try {
            if (API) {
              var data = await call('GET', '/data?name=' + encodeURIComponent(d[0]));
              if (d[2] === 'EXAMPLES') window.EXAMPLES = Object.assign(window.EXAMPLES || {}, data);
              else window[d[2]] = data;
            } else {
              await script('data/words/' + d[1]);
            }
          } catch (e) { failed = true; }
        });
      }, Promise.resolve()).then(function () { if (failed) extras = null; }); // 실패한 게 있으면 다음 호출 때 다시
      return extras;
    },
    // 듣기 문항·대본 (회차 하나). 서버에서는 로그인한 사람만 (/data, 이름 listen-{회차 id})
    listening: async function (setId, file) {
      if (API) return call('GET', '/data?name=' + encodeURIComponent('listen-' + setId), null, 15000);
      return (await fetch('data/listening/' + file)).json();
    },
    // 내 단어 사진 등록: 단어장에 있는 단어의 뜻 {영어: 뜻}. 서버가 없거나 아직 이 기능이 없으면 빈 것 → 기본 사전만 씀
    lookup: async function (words) {
      if (!API || !words.length) return {};
      try { return (await call('POST', '/lookup', { words: words.slice(0, 80) }, 8000)).found || {}; } catch (e) { return {}; }
    },
    // 단어장 예문 중 해석에 이 뜻이 나오는 것만. 없으면 null
    bookExample: function (word, ko) {
      var ex = window.EXAMPLES && window.EXAMPLES[String(word || '').toLowerCase()];
      return ex && ex.en && KoFit.fits(ex.ko, ko) ? { en: ex.en, ko: ex.ko } : null;
    },
    // 내 단어 예문을 AI로 (단어 서버가 만들고 저장). 안 되면 학생에게 보일 이유를 e.why에 담아 오류
    example: async function (word, ko) {
      try {
        if (!API) throw new Error('no api');
        var r = await call('POST', '/example', { word: word, ko: ko }, 30000);
        return { en: r.en, ko: r.ko };
      } catch (e) {
        e.why = e.message === 'limit' || e.message === 'full' ? '오늘 만들 수 있는 예문을 다 썼어요. 아침 9시가 지나면 다시 만들 수 있어요.'
          : e.message === 'meaning' ? '이 뜻으로는 예문을 못 만들었어요. 철자와 뜻을 확인해 주세요.'
          : e.message === 'input' ? '이 단어는 예문을 만들 수 없어요. 영어 철자와 한글 뜻을 확인해 주세요.'
          : '예문을 만들지 못했어요. 잠시 뒤 단어를 눌러 다시 만들어 주세요.';
        throw e;
      }
    },
    // 퀴즈 오답 분석 (단어 서버가 AI로). 반환 {total, blank, seen, points, tip}. 안 되면 e.why에 이유, 오늘은 더 안 되면 e.done
    feedback: async function (wrongs) {
      try {
        if (!API) throw new Error('no api');
        return await call('POST', '/feedback', { items: wrongs.map(function (r) { return { word: r.word, ko: r.ko, input: r.input || '' }; }) }, 30000);
      } catch (e) {
        e.done = e.message === 'limit' || e.message === 'full' || e.message === 'login';
        e.why = e.message === 'login' ? '로그인한 학생만 분석을 받을 수 있어요.'
          : e.done ? '오늘 받을 수 있는 분석을 다 썼어요. 아침 9시가 지나면 다시 받을 수 있어요.'
          : '지금은 분석을 가져오지 못했어요. 잠시 뒤 다시 눌러 주세요.';
        throw e;
      }
    },
    // 해금 시험 (학생)
    state: function (setId) { return call('GET', '/state?set=' + encodeURIComponent(setId || 'core')); },
    start: function (setId, kind) { return call('POST', '/start', { set: setId || 'core', kind: kind }); },
    submit: function (id, answers) { return call('POST', '/submit', { id: id, answers: answers }); },
    // 선생님
    progress: function () { return call('GET', '/progress'); },
    adminGates: function (setId) { return call('GET', '/admin/gates?set=' + encodeURIComponent(setId || 'core')); },
    adminGate: function (data) { return call('POST', '/admin/gate', data); },
  };
  window.Words = Words;
})();
