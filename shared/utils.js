// 앱 버전: main에 배포할 때마다 올림 (홈 아래·선생님 설정에 표시)
window.APP_VERSION = '2.11.1';
// ── Utils ──────────────────────────────────────────────────────────────────
const Utils = {
  // 단어 배열을 주차별로 묶음 (Day 태그 우선, 없으면 perWeek개씩). vocab 주차 그리드·홈 주간 진도 공통
  // 'Day N' 표시의 N (띄어쓰기 없는 'Day22'도). 없으면 0
  dayNum(tag) {
    var m = /^\s*day\s*(\d+)/i.exec(String(tag == null ? '' : tag));
    return m ? parseInt(m[1], 10) : 0;
  },
  groupByWeek(words, perWeek) {
    perWeek = perWeek || 100;
    var hasDayTag = words.length > 0 && this.dayNum(words[0][2]) > 0;
    var weeks = {};
    for (var i = 0; i < words.length; i++) {
      var wk = hasDayTag ? (this.dayNum(words[i][2]) || (Math.floor(i / perWeek) + 1))
                         : Math.floor(i / perWeek) + 1;
      if (!weeks[wk]) weeks[wk] = { words: [], count: 0 };
      weeks[wk].words.push(words[i]);
      weeks[wk].count++;
    }
    return weeks;
  },

  // 노선도(speak-daily 동일): 주차 = 정거장. weeks: {주차: {words}}, opt: {cur, exam, correct(맞힌 단어 키 객체), onPick(함수 이름)}
  // 맞힌 비율 80% 이상인 주차는 지나간 정거장(pass), cur까지 선을 초록으로 채움
  routeHtml(weeks, opt) {
    opt = opt || {};
    var nums = Object.keys(weeks).map(Number).sort(function (a, b) { return a - b; });
    if (nums.length < 2 || nums.length > 16) return '';
    var cw = opt.correct || {}, key = (typeof DB !== 'undefined' && DB._wordKey) ? DB._wordKey.bind(DB) : function (w) { return String(w).toLowerCase(); }; // db.js는 const DB라 window.DB가 없음
    var cur = Number(opt.cur) || 0;
    var ci = nums.indexOf(cur);
    var p = ci > 0 ? ci / (nums.length - 1) : 0;
    return '<ol class="route" style="--p:' + p.toFixed(3) + '" aria-label="주차 노선">' + nums.map(function (n) {
      var list = weeks[n].words || [], ok = 0;
      for (var i = 0; i < list.length; i++) if (cw[key(list[i][0])]) ok++;
      var cls = (n === cur ? 'cur' : (list.length && ok / list.length >= 0.8 ? 'pass' : '')) + (Number(opt.exam) === n ? ' exam' : '');
      var pct = list.length ? Math.round(ok / list.length * 100) : 0;
      return '<li class="' + cls.trim() + '"' + (opt.onPick ? ' onclick="' + opt.onPick + '(' + n + ')"' : '') +
        ' title="' + n + '주차 · 맞힌 ' + pct + '%"><i></i>' + n + '</li>';
    }).join('') + '</ol>';
  },

  // ── TTS ──
  // 영어 원어민 음성 선택 (품질 순서)
  pickVoice() {
    const voices = (window.speechSynthesis && window.speechSynthesis.getVoices()) || [];
    for (const name of ['Google US English', 'Samantha', 'Alex', 'Karen', 'Daniel', 'Moira', 'Rishi']) {
      const v = voices.find(v => v.name.includes(name));
      if (v) return v;
    }
    return voices.find(v => v.lang === 'en-US') || voices.find(v => v.lang.startsWith('en')) || null;
  },

  // 읽기 정지. 예약해 둔 대체 읽기까지 취소해야 하므로 speechSynthesis.cancel() 대신 이걸 쓴다.
  stop() {
    clearTimeout(Utils._watch);
    Utils._utterance = null;
    if (window.speechSynthesis) window.speechSynthesis.cancel();
  },

  // speechSynthesis.speak 대신 사용. 'Google …' 같은 인터넷 음성은 가끔 시작을 못 하므로,
  // 2.5초 안에 시작하지 않거나 음성 오류가 나면 그 한 번만 기기에 설치된 음성으로 읽는다.
  say(u) {
    const synth = window.speechSynthesis;
    clearTimeout(Utils._watch);
    Utils._utterance = u; // 재생 중에 메모리에서 지워지지 않게 붙잡아 둠
    const local = u.voice && u.voice.localService === false &&
      synth.getVoices().find(v => v.localService && v.lang.slice(0, 2) === u.lang.slice(0, 2));
    if (local) {
      const onend = u.onend, onerror = u.onerror;
      const fallback = () => {
        if (Utils._utterance !== u) return;
        clearTimeout(Utils._watch);
        u.onstart = u.onend = u.onerror = null;
        synth.cancel();
        const r = new SpeechSynthesisUtterance(u.text);
        r.lang = u.lang; r.rate = u.rate; r.pitch = u.pitch; r.voice = local;
        r.onend = onend; r.onerror = onerror;
        Utils._utterance = r;
        synth.speak(r);
      };
      u.onstart = () => clearTimeout(Utils._watch);
      u.onend = e => { clearTimeout(Utils._watch); if (onend) onend.call(u, e); };
      u.onerror = e => {
        if (['network', 'synthesis-failed', 'synthesis-unavailable', 'voice-unavailable', 'audio-busy'].includes(e.error)) { fallback(); return; }
        if (Utils._utterance === u) clearTimeout(Utils._watch);
        if (onerror) onerror.call(u, e);
      };
      Utils._watch = setTimeout(fallback, 2500);
    }
    synth.speak(u);
  },

  speak(text, rate) {
    if (!window.speechSynthesis) return;
    Utils.stop();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US';
    u.rate = rate || 0.85;
    u.pitch = 1.0;
    const voice = Utils.pickVoice(); // 목록이 아직 비었으면 기본 en-US 음성으로 바로 읽음
    if (voice) u.voice = voice;
    Utils.say(u);
  },

  // ── Date ──
  today() {
    const d = new Date();
    return d.toISOString().slice(0, 10);
  },

  // ── 이미지 URL: 단어 뜻 기반 구체적 장면 묘사 ──
  pollUrl(en, ko) {
    // 한국어 뜻에서 핵심어 추출
    const mainKo = (ko || '').split(/[,\/;]/)[0].trim();

    // 단어별 커스텀 프롬프트 (구체적 장면)
    const customPrompts = {
      'abandon': 'empty broken-down van abandoned on a road, flat illustration',
      'absorb': 'sponge soaking up blue water, cross-section view, flat illustration',
      'accelerate': 'sports car on highway with speed lines, flat illustration',
      'adapt': 'chameleon changing color on different backgrounds, flat illustration',
      'adequate': 'measuring cup filled exactly to the line, flat illustration',
      'advocate': 'person standing at podium speaking to crowd, flat illustration',
      'alert': 'bright red alarm bell ringing, flat illustration',
      'ambiguous': 'optical illusion image showing two different shapes, flat illustration',
      'ancient': 'ancient stone ruins with moss, flat illustration',
      'anxiety': 'person with thought bubbles swirling around head, flat illustration',
      'authentic': 'gold seal of authenticity stamp, flat illustration',
      'barrier': 'concrete wall blocking a path, flat illustration',
      'benefit': 'person receiving a gift wrapped in ribbon, flat illustration',
      'bloom': 'flower blooming from bud to full flower, flat illustration',
      'boundary': 'fence line separating two areas, flat illustration',
      'burden': 'person carrying heavy rocks on back, flat illustration',
      'calm': 'still lake reflecting mountains at sunrise, flat illustration',
      'capture': 'butterfly net catching a butterfly, flat illustration',
      'collapse': 'building crumbling into pieces, flat illustration',
      'compassion': 'person comforting another with hand on shoulder, flat illustration',
      'conflict': 'two opposing arrows clashing in the middle, flat illustration',
      'courage': 'lion standing tall on a rock, flat illustration',
      'creativity': 'colorful lightbulb with art supplies around it, flat illustration',
      'cultivate': 'hands planting a seed in soil, flat illustration',
      'curiosity': 'cat looking into an open box with question marks, flat illustration',
      'decay': 'apple rotting on a wooden surface, flat illustration',
      'dedicate': 'person kneeling in front of an altar, flat illustration',
      'defeat': 'chess king piece toppled over, flat illustration',
      'determination': 'person climbing steep mountain face, flat illustration',
      'discipline': 'military-style checklist on a clipboard, flat illustration',
      'discover': 'person with magnifying glass finding treasure, flat illustration',
      'disperse': 'seeds flying away from a dandelion, flat illustration',
      'dominate': 'chess queen piece towering over other pieces, flat illustration',
      'dream': 'person sleeping with thought bubble of stars, flat illustration',
      'drought': 'cracked dry earth with wilting plant, flat illustration',
      'ecology': 'circular ecosystem diagram with animals and plants, flat illustration',
      'educate': 'teacher at blackboard with students, flat illustration',
      'emerge': 'butterfly emerging from chrysalis, flat illustration',
      'empathy': 'two people with matching heart symbols, flat illustration',
      'endure': 'person walking through heavy rain and wind, flat illustration',
      'enhance': 'before and after image with improvement arrow, flat illustration',
      'erosion': 'cliff face being worn away by waves, flat illustration',
      'evaporate': 'puddle of water turning into steam rising up, flat illustration',
      'evolve': 'evolution chart from fish to upright human, flat illustration',
      'exploit': 'person extracting oil from ground with machine, flat illustration',
      'extinction': 'last remaining dinosaur standing alone, flat illustration',
      'failure': 'rocket crashed on launchpad, flat illustration',
      'faith': 'person reaching toward glowing light, flat illustration',
      'fertility': 'lush green field with abundant crops, flat illustration',
      'flourish': 'plant growing vigorously with many leaves, flat illustration',
      'forgive': 'broken chain being reconnected with golden link, flat illustration',
      'foundation': 'building blueprint showing strong base, flat illustration',
      'fragile': 'glass vase with crack lines, flat illustration',
      'freedom': 'bird flying out of open cage, flat illustration',
      'frustration': 'person hitting desk with fist, angry expression, flat illustration',
      'generate': 'factory with gears producing output, flat illustration',
      'growth': 'seedling growing into tall tree, time-lapse sequence, flat illustration',
      'habitat': 'diverse ecosystem with various animals in natural setting, flat illustration',
      'harvest': 'farmer collecting ripe golden wheat, flat illustration',
      'heal': 'bandage unwrapping to reveal healthy skin, flat illustration',
      'heritage': 'old family photo album with ancestral items, flat illustration',
      'hierarchy': 'pyramid organizational chart, flat illustration',
      'hope': 'tiny plant growing through crack in concrete, flat illustration',
      'humility': 'person bowing respectfully before another, flat illustration',
      'iceberg': 'iceberg with large portion underwater, flat illustration',
      'illuminate': 'candle lighting up dark room, flat illustration',
      'imagine': 'person with cloud thought bubble containing colorful images, flat illustration',
      'immune': 'shield blocking incoming arrows, flat illustration',
      'innovate': 'lightbulb with gears inside, flat illustration',
      'integrity': 'unbroken circle of gold, flat illustration',
      'isolate': 'single island in the middle of ocean, flat illustration',
      'justice': 'balanced scales of justice, flat illustration',
      'kindness': 'person giving flower to another person, flat illustration',
      'knowledge': 'open book with light rays coming out, flat illustration',
      'leadership': 'person standing at front guiding group up mountain, flat illustration',
      'legacy': 'old tree with many branches reaching outward, flat illustration',
      'liberate': 'person breaking free from chains, flat illustration',
      'loyalty': 'dog sitting faithfully beside its owner, flat illustration',
      'maintain': 'wrench maintaining a machine, flat illustration',
      'manifest': 'hand revealing hidden object, flat illustration',
      'migrate': 'birds flying in V-formation across sky, flat illustration',
      'momentum': 'snowball rolling downhill growing larger, flat illustration',
      'nourish': 'hand watering a growing plant, flat illustration',
      'obstacle': 'large boulder blocking a path, flat illustration',
      'overcome': 'person jumping over hurdle, flat illustration',
      'persist': 'person continuing to walk despite heavy wind, flat illustration',
      'pioneer': 'person standing at unexplored frontier, flat illustration',
      'pollution': 'factory chimney with dark smoke over city, flat illustration',
      'potential': 'acorn next to giant oak tree, flat illustration',
      'preserve': 'jar containing preserved fruit, flat illustration',
      'progress': 'staircase going upward with progress markers, flat illustration',
      'protect': 'umbrella shielding from rain, flat illustration',
      'purify': 'dirty water filtering through layers to become clean, flat illustration',
      'purpose': 'compass pointing in clear direction, flat illustration',
      'radical': 'tree with roots being cut at the base, flat illustration',
      'reconcile': 'two hands shaking across a divide, flat illustration',
      'reflect': 'mirror image of person thinking, flat illustration',
      'reinforce': 'steel beams strengthening a structure, flat illustration',
      'resilience': 'rubber ball bouncing back from floor, flat illustration',
      'restore': 'before-after image of old building being renovated, flat illustration',
      'reveal': 'curtain being pulled back to show hidden scene, flat illustration',
      'sacrifice': 'person giving away last piece of bread, flat illustration',
      'scatter': 'seeds being thrown into wind in all directions, flat illustration',
      'shelter': 'small house with warm light in dark storm, flat illustration',
      'shrink': 'object getting progressively smaller in sequence, flat illustration',
      'simplify': 'complex equation reducing to simple expression, flat illustration',
      'soar': 'eagle soaring high above clouds, flat illustration',
      'stability': 'three-legged stool standing firmly, flat illustration',
      'strength': 'muscular arm flexing, flat illustration',
      'struggle': 'person pushing against strong wind, flat illustration',
      'summit': 'mountain peak with flag at top, flat illustration',
      'sustain': 'ecosystem circular flow chart, flat illustration',
      'transform': 'caterpillar cocoon becoming butterfly, flat illustration',
      'trust': 'two people standing on a tightrope together, flat illustration',
      'unity': 'multiple hands joining together in circle, flat illustration',
      'vision': 'eye with telescope looking into distance, flat illustration',
      'vulnerable': 'turtle without its shell, flat illustration',
      'wisdom': 'old owl with glasses reading a book, flat illustration',
    };

    const word = en.toLowerCase();
    let prompt;
    if (customPrompts[word]) {
      prompt = customPrompts[word];
    } else {
      // 기본 프롬프트: 영어 단어 + 핵심 한국어 뜻으로 구체적 장면
      const koClean = mainKo.replace(/[~하다하는이기]/g, '').trim();
      prompt = `${en} concept ${koClean} simple clear scene flat illustration white background no text`;
    }

    const p = encodeURIComponent(prompt);
    const seed = this.wordSeed(en);
    return `https://image.pollinations.ai/prompt/${p}?width=300&height=300&seed=${seed}&nologo=true&model=flux`;
  },

  wordSeed(word) {
    let h = 0;
    for (const c of word) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return h % 9999;
  },

  // ── 정답 체크 ──
  normalize(s) {
    return (s || '').replace(/[~\-().\[\]?!]/g, ' ')
      .replace(/\s+/g, ' ').trim().toLowerCase();
  },

  checkAnswer(input, correct) {
    const inp = this.normalize(input);
    if (!inp) return 'wrong';
    const answers = (correct || '').split(/[,\/]/).map(s => this.normalize(s)).filter(Boolean);

    // 완전 일치
    if (answers.some(a => a === inp)) return 'exact';

    // 핵심어 추출 함수 (하다/되다/이다 등 어미 제거)
    const coreOf = s => s.replace(/하다$|되다$|이다$|하는$|한$|할$|시키다$/, '').trim();
    const inpCore = coreOf(inp);

    if (answers.some(a => {
      const aCore = coreOf(a);
      // 핵심어 일치
      if (aCore.length >= 2 && aCore === inpCore) return true;
      // 정답에 입력 포함 (2글자 이상)
      if (a.includes(inp) && inp.length >= 2) return true;
      // 입력에 정답 포함
      if (inp.includes(a) && a.length >= 2) return true;
      // 정답 첫 단어 일치
      const aFirst = a.split(' ')[0];
      if (aFirst.length >= 2 && (inp === aFirst || inp.startsWith(aFirst))) return true;
      // 핵심어 포함 관계 (3글자 이상)
      if (aCore.length >= 3 && inpCore.length >= 2 && aCore.includes(inpCore)) return true;
      return false;
    })) return 'close';

    return 'wrong';
  },

  fmtTime(sec) {
    const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
    return m + ':' + String(s).padStart(2, '0');
  },

  // ── Shuffle ──
  shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  },

  // ── 연상법 가져오기 ──
  getMnemonic(en, ko) {
    const key = (en || '').toLowerCase();
    // Firebase 커스텀 연상법 우선
    if (window._mnemonicOverrides && window._mnemonicOverrides[key]) {
      return window._mnemonicOverrides[key];
    }
    // 기본 연상법
    if (window.MNEMONICS && window.MNEMONICS[key]) {
      return window.MNEMONICS[key];
    }
    return null;
  },

  // ── 가로모드 강제 전환 (버튼 토글) ──
  toggleLandscape() {
    var isOn = document.documentElement.classList.toggle('force-landscape');
    localStorage.setItem('force_landscape', isOn ? '1' : '0');
    // 지원 기기는 실제 화면 방향도 시도 (실패해도 무시 - CSS 회전이 대체)
    try {
      if (isOn && screen.orientation && screen.orientation.lock) {
        screen.orientation.lock('landscape').catch(function(){});
      } else if (!isOn && screen.orientation && screen.orientation.unlock) {
        screen.orientation.unlock();
      }
    } catch(e) {}
    var btn = document.querySelector('.rotate-btn');
    if (btn) btn.textContent = isOn ? '📱' : '🔄';
  },

  applyLandscapePref() {
    var saved = localStorage.getItem('force_landscape');
    if (saved === '1') {
      document.documentElement.classList.add('force-landscape');
      var btn = document.querySelector('.rotate-btn');
      if (btn) btn.textContent = '📱';
    }
    // 모바일/태블릿에서만 버튼 표시
    var isTouchDevice = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (isTouchDevice) {
      document.querySelectorAll('.rotate-btn').forEach(function(b){ b.style.display = 'flex'; });
    }
  },

  // 공용 토스트 (vocab·index·review 공통). opt: {action:'버튼 글', onAction:fn, ms:3000}
  // 한 번에 하나만, 화면 아래 가운데, 줄바꿈 허용(max-width 90%), 스크린리더에 읽힘(role=status)
  toast(msg, opt) {
    opt = opt || {};
    var t = document.getElementById('app-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'app-toast';
      t.className = 'app-toast';
      t.setAttribute('role', 'status');
      t.setAttribute('aria-live', 'polite');
      document.body.appendChild(t);
    }
    t.innerHTML = '';
    var span = document.createElement('span');
    span.className = 'app-toast-msg';
    span.textContent = msg;
    t.appendChild(span);
    if (opt.action && typeof opt.onAction === 'function') {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'app-toast-act';
      b.textContent = opt.action;
      b.onclick = function () { Utils.hideToast(); opt.onAction(); };
      t.appendChild(b);
    }
    t.classList.add('show');
    clearTimeout(t._timer);
    t._timer = setTimeout(Utils.hideToast, opt.ms || (opt.action ? 4000 : 3000));
  },
  hideToast() {
    var t = document.getElementById('app-toast');
    if (t) { clearTimeout(t._timer); t.classList.remove('show'); }
  },

  // 화면에 글자로 쓸 때 태그가 되지 않게
  esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); },

  // 화면 안 확인 시트 (브라우저 confirm 대신). opt: {title, body, ok:'확인 글', cancel:'취소 글', danger:true}
  // → Promise<boolean> (확인 = true, 취소·바깥 탭·Esc = false). choice:true면 버튼 둘 다 고르기라서 바깥 탭·Esc = null
  ask(opt) {
    opt = opt || {};
    return new Promise(function (resolve) {
      var old = document.getElementById('ask-sheet');
      if (old && old._done) old._done(false);
      Utils.hideToast(); // 알림이 시트 제목을 가리지 않게
      var bg = document.createElement('div');
      bg.className = 'sheet-bg ask-bg open';
      var sh = document.createElement('div');
      sh.className = 'sheet ask-sheet';
      sh.id = 'ask-sheet';
      sh.setAttribute('role', 'alertdialog');
      sh.setAttribute('aria-modal', 'true');
      sh.setAttribute('aria-labelledby', 'ask-title');
      var t = document.createElement('div'); t.className = 'ask-title'; t.id = 'ask-title'; t.textContent = opt.title || '';
      sh.appendChild(t);
      if (opt.body) { var b = document.createElement('div'); b.className = 'ask-body'; b.textContent = opt.body; sh.appendChild(b); }
      var row = document.createElement('div'); row.className = 'ask-row';
      var no = document.createElement('button'); no.type = 'button'; no.className = 'btn ask-no'; no.textContent = opt.cancel || '취소';
      var yes = document.createElement('button'); yes.type = 'button'; yes.className = 'btn ask-yes ' + (opt.danger ? 'btn-danger' : 'btn-gold'); yes.textContent = opt.ok || '확인';
      row.appendChild(no); row.appendChild(yes); sh.appendChild(row);
      var prevFocus = document.activeElement;
      function done(v) {
        if (sh._closed) return; sh._closed = true;
        document.removeEventListener('keydown', onKey, true);
        sh.classList.remove('open'); bg.classList.remove('open');
        setTimeout(function () { bg.remove(); sh.remove(); }, 200);
        try { if (prevFocus && prevFocus.focus) prevFocus.focus(); } catch (e) {}
        resolve(v);
      }
      function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); done(opt.choice ? null : false); } }
      sh._done = done;
      no.onclick = function () { done(false); };
      yes.onclick = function () { done(true); };
      bg.onclick = function () { done(opt.choice ? null : false); };
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(bg); document.body.appendChild(sh);
      void sh.offsetWidth;
      sh.classList.add('open');
      (opt.danger ? no : yes).focus(); // 지우기 같은 위험한 확인은 '취소'에 먼저 초점
    });
  },
};

// 발음 미리 깨우기: 인터넷 음성은 첫 발음이 0.6~1.5초 늦다. 첫 클릭 때 소리 없이 한 번 읽어 두면 0.3초 안팎.
// (버튼 자체의 읽기가 먼저 실행된 뒤라, 읽는 중이면 건너뛴다)
if (typeof document !== 'undefined' && window.speechSynthesis) {
  window.speechSynthesis.getVoices(); // 음성 목록 불러오기 시작
  const warm = () => {
    const synth = window.speechSynthesis;
    if (synth.speaking || synth.pending) { document.removeEventListener('click', warm); return; }
    const voice = Utils.pickVoice();
    if (!voice) return; // 목록이 아직이면 다음 클릭에
    document.removeEventListener('click', warm);
    if (voice.localService !== false) return;
    const u = new SpeechSynthesisUtterance('a');
    u.voice = voice; u.lang = 'en-US'; u.volume = 0;
    Utils._warm = u;
    synth.speak(u);
  };
  document.addEventListener('click', warm);
}

// 누르는 div(role="button")도 키보드 Enter·Space로 눌리게 (onkeydown을 따로 단 요소는 그쪽이 처리)
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var el = e.target;
    if (!el || !el.getAttribute || el.getAttribute('role') !== 'button') return;
    if (/^(BUTTON|A|INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.hasAttribute('onkeydown')) return;
    e.preventDefault();
    el.click();
  });
}
