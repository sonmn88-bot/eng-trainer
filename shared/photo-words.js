// 내 단어 '사진으로 넣기': 사진 → 영어 단어 고르기 → 뜻 채우기 → 확인 → 저장
// 사진은 기기 안에서만 읽고(shared/ocr.js) 어디에도 저장하거나 보내지 않는다.
//   PhotoWords.open({ file, folderId, folders: [{id,name}], where(word), save(items, folderId) })
//     where(word) → { mine: 저장된 내 단어 | null, folders: [{ id, name }] }  (다른 폴더에 이미 있는지)
//   PhotoWords.pick(ocr결과, 사전) → { list: true/false, words: [...] }   화면 없이 쓰는 부분 (tests/photo-words-unit.js)
(function () {
  // ── 사전 ──
  var dictP = null;
  function parseDict(text) {
    var m = new Map();
    text.split('\n').forEach(function (l) { var p = l.split('\t'); if (p[1]) m.set(p[0], { ko: p[1], src: p[2] === 'a' ? 'ai' : 'dict' }); });
    return m;
  }
  function dict() {
    if (!dictP) dictP = fetch('vendor/dict/enko.txt').then(function (r) { if (!r.ok) throw new Error('dict'); return r.text(); }).then(parseDict).catch(function (e) { dictP = null; throw e; });
    return dictP;
  }

  // ── 단어 고르기 ──
  // 단어장에 붙는 품사·머리글, 그리고 지문에서 굳이 보여 줄 필요 없는 아주 쉬운 말
  var LABEL = /^(n|v|vt|vi|a|ad|adj|adv|prep|conj|pron|int|pl|phr|syn|ant|cf|ex|sb|sth|day|unit|voca|word|words|chapter|lesson|part|no)$/;
  var POS = /^\(?(n|v|vt|vi|a|ad|adj|adv|prep|conj|pron|int)\.\)?$/i; // 점이 붙은 품사는 앞뒤 낱말과 잇지 않음
  var EASY = new Set(('a an the i me my mine you your yours he him his she her hers it its we us our ours they them their theirs this that these those who whom whose which what when where why how ' +
    'is am are was were be been being do does did done doing have has had having will would shall should can could may might must not no nor and or but so if as than then ' +
    'of in on at to for from by with about into over under up down out off again there here all any both each few more most other some such only own same too very just also ' +
    'one two three four five six seven eight nine ten first go goes went gone going get gets got come comes came make makes made take takes took say says said see sees saw seen ' +
    'know knows knew think thinks thought want like look use used day days time times year years man men woman women people thing things way ways good new old big small ' +
    'yes well now never always often after before because while during between through until since once don can t s ll re ve d m').split(' '));
  var JOIN = /^(be|to|of|for|in|on|at|as|with|up|out|off|by|from|into|over|away|about|down|than|the|a|an|one's|oneself|after|against|through|back)$/;

  function variants(w) { // 원형 후보 (사전에 있는지는 부르는 쪽이 확인)
    var o = [], cut = function (n) { return w.slice(0, -n); }, dbl = function (s) { return /([b-df-hj-np-tv-z])\1$/.test(s) ? s.slice(0, -1) : null; };
    if (/ies$/.test(w)) o.push(cut(3) + 'y');
    if (/ves$/.test(w)) o.push(cut(3) + 'f', cut(3) + 'fe');
    if (/es$/.test(w)) o.push(cut(1), cut(2));
    else if (/[^s]s$/.test(w)) o.push(cut(1));
    if (/ied$/.test(w)) o.push(cut(3) + 'y');
    if (/ed$/.test(w)) o.push(cut(1), cut(2), dbl(cut(2)));
    if (/ing$/.test(w)) o.push(cut(3) + 'e', cut(3), dbl(cut(3)));
    if (/ier$/.test(w)) o.push(cut(3) + 'y');
    if (/iest$/.test(w)) o.push(cut(4) + 'y');
    if (/er$/.test(w)) o.push(cut(1), cut(2), dbl(cut(2)));
    if (/est$/.test(w)) o.push(cut(2), cut(3), dbl(cut(3)));
    return o.filter(function (x) { return x && x.length > 2; });
  }
  function base(w, D) { // 원형. 사전에 그대로 있으면 그대로, 'go의 과거형' 같은 풀이면 그 원형으로
    var e = D.get(w);
    if (e) { var m = /^([a-z]+)의 (과거|복수|현재|삼인칭|3인칭|비교급|최상급)/.exec(e.ko); return m && D.has(m[1]) ? m[1] : w; }
    return variants(w).find(function (x) { return D.has(x); }) || null;
  }
  // 사전에 없는 글자: 한 글자만 다르게 읽은 것이면 고쳐 줌 (자주 헷갈리는 모양이 하나뿐일 때만)
  var LOOK = { a: 'oeu', b: 'hl', c: 'eo', d: 'a', e: 'co', f: 't', g: 'qy', h: 'bnk', i: 'lj', j: 'i', k: 'h', l: 'it', m: 'n', n: 'umhr', o: 'aec', q: 'g', r: 'vn', s: 'e', t: 'lf', u: 'nva', v: 'ruy', w: 'v', x: 'k', y: 'gv', z: 's' };
  function mend(w, D) {
    if (w.length < 4) return null;
    var hits = new Set(), add = function (x) { if (D.has(x) || variants(x).some(function (v) { return D.has(v); })) hits.add(x); };
    for (var i = 0; i < w.length; i++) (LOOK[w[i]] || '').split('').forEach(function (c) { add(w.slice(0, i) + c + w.slice(i + 1)); });
    [[/rn/g, 'm'], [/m/g, 'rn'], [/cl/g, 'd'], [/d/g, 'cl'], [/vv/g, 'w'], [/b/g, 't']].forEach(function (r) { if (r[0].test(w)) add(w.replace(r[0], r[1])); });
    return hits.size === 1 ? hits.values().next().value : null;
  }

  function pick(res, D) {
    // 줄마다 영어 토막만 남김. 숫자·한자(한글을 잘못 읽은 것)가 섞인 토막은 버림
    var lines = res.lines.map(function (l) {
      var end = -1; // 발음기호 [biərd]·/biərd/ 가 끝나는 토막 (안쪽은 글자가 영어처럼 보여도 단어가 아님)
      return l.words.map(function (w, i) {
        if (i > end) {
          if (/^\[/.test(w.t)) { end = i; for (var j = i; j < l.words.length; j++) if (/\]/.test(l.words[j].t)) { end = j; break; } }
          else if (/^\//.test(w.t)) for (var k = i; k < l.words.length; k++) if (/.\/$/.test(l.words[k].t)) { end = k; break; }
        }
        var ipa = i <= end || /\]$/.test(w.t), skip = POS.test(w.t);
        var t = w.t.replace(/[\u2018\u2019`]/g, "'").replace(/^[^A-Za-z]+(?=[A-Za-z]{2})/, function (x) { return /[0-9\u3400-\u9fff]/.test(x) ? x : ''; }).replace(/[.,;:!?"')\]~…]+$/, '').replace(/^["'(\[]+/, '');
        if (/^[A-Z]{3,}$/.test(t) && !base(t.toLowerCase(), D) && !mend(t.toLowerCase(), D)) skip = true; // 한글을 대문자로 잘못 읽은 부스러기
        var eng = !skip && /^[A-Za-z][A-Za-z'-]*$/.test(t);
        return { t: t, p: w.p, ok: eng && !ipa, ipa: eng && ipa };
      });
    });
    // 줄 끝에서 하이픈으로 잘린 낱말 잇기
    for (var i = 0; i + 1 < lines.length; i++) {
      var a = lines[i][lines[i].length - 1], b = lines[i + 1][0];
      if (a && b && a.ok && b.ok && /[a-z]-$/.test(a.t) && base((a.t.slice(0, -1) + b.t).toLowerCase(), D)) { a.t = a.t.slice(0, -1) + b.t; b.ok = false; }
    }
    var count = function (l) { return l.filter(function (w) { return w.ok && w.t.length > 2; }).length; };
    var longs = lines.filter(function (l) { return count(l) >= 5; }).length;
    var shorts = lines.filter(function (l) { var n = count(l); return n >= 1 && n <= 4 && l.some(function (w) { return w.ok && w.t.length > 2 && !LABEL.test(w.t.toLowerCase()) && base(w.t.toLowerCase(), D); }); }).length;
    var list = shorts >= 1 && shorts >= longs * 0.7; // 단어장·손글씨 목록(짧은 줄)인지, 지문(긴 줄)인지
    if (!list) lines.forEach(function (l) { l.forEach(function (w) { if (w.ipa) w.ok = true; }); }); // 지문 속 대괄호·빗금은 발음기호가 아니라 진짜 단어 ([emphasis added], [accurate / inaccurate])

    var seen = new Set(), out = [];
    var push = function (raw, p, main) {
      var w = raw.toLowerCase().replace(/^-+|-+$/g, '');
      if (w.length < 3 || LABEL.test(w) || seen.has(w)) return;
      var b = base(w, D), fixed = null;
      if (!b && w.includes('-') && w.split('-').every(function (x) { return base(x, D); })) b = w;
      if (!b) { fixed = mend(w, D); if (fixed) b = base(fixed, D); }
      if (!b && (w.length < 4 || p < 0.5 || (!list && /^[A-Z]/.test(raw)))) return; // 못 읽은 부스러기·고유명사
      seen.add(w);
      var word = fixed || w; // 보여 줄 말: 사전에 그대로 있으면 그대로, 아니면 원형
      if (b && !D.has(word)) word = b;
      if (b && D.has(word) && b !== word) word = b;
      if (out.some(function (x) { return x.word === word; })) return;
      out.push({ word: word, alt: fixed || w, raw: fixed ? w : null, sure: !!b, main: main, easy: EASY.has(w) || EASY.has(word) });
    };
    lines.forEach(function (l) {
      var short = count(l) <= 4;
      if (list && short) { // 숙어: 이어진 토막이 통째로 사전에 있거나 전치사·be가 끼어 있으면 하나로
        var run = [];
        var flush = function () {
          var ws = run.filter(function (w, i) { return !(LABEL.test(w.t.toLowerCase()) && (i === run.length - 1 || i === 0)) || (w.t.length === 1 && i === 0 && run.length > 2); });
          var ph = ws.map(function (w) { return w.t.toLowerCase(); }).join(' ');
          if (ws.length > 1 && ws.length <= 5 && (D.has(ph) || (ws.some(function (w) { return JOIN.test(w.t.toLowerCase()); }) && ws.some(function (w) { return base(w.t.toLowerCase(), D) && w.t.length > 2; })))) {
            if (!seen.has(ph)) { seen.add(ph); out.push({ word: ph, alt: ph, raw: null, sure: true, main: true, easy: false }); }
          } else ws.forEach(function (w) { push(w.t, w.p, true); });
          run = [];
        };
        l.forEach(function (w) { if (w.ok) run.push(w); else flush(); }); flush();
      } else l.forEach(function (w) { if (w.ok) push(w.t, w.p, !list); });
    });
    return { list: list, words: out };
  }

  // 뜻 채우기: 선생님 단어장(서버) → 기본 사전. 단어장에 원래 꼴이 있으면 그 꼴을 씀 (compelling처럼 원형과 뜻이 다른 말)
  async function meanings(words, D) {
    var ask = []; words.forEach(function (w) { [w.word, w.alt].forEach(function (x) { if (x && ask.indexOf(x) < 0) ask.push(x); }); });
    var book = {};
    for (var i = 0; i < ask.length; i += 80) Object.assign(book, window.Words && Words.lookup ? await Words.lookup(ask.slice(i, i + 80)) : {});
    words.forEach(function (w) {
      if (w.ko != null) return;
      if (book[w.alt]) { w.word = w.alt; w.ko = book[w.alt]; w.src = 'book'; }
      else if (book[w.word]) { w.ko = book[w.word]; w.src = 'book'; }
      else { var e = D.get(w.word); w.ko = e ? e.ko : ''; w.src = e ? e.src : ''; }
    });
  }

  // ── 화면 ──
  var esc = function (s) { return Utils.esc(s); };
  var el = null, S = null, prevFocus = null;
  var SRC = { book: '단어장 뜻', dict: '사전 뜻', ai: 'AI가 쓴 뜻', mine: '저장한 뜻', me: '고친 뜻' };

  function close() {
    if (!el) return;
    if (S && S.url) URL.revokeObjectURL(S.url);
    el.remove(); el = null; S = null;
    document.body.style.overflow = '';
    try { if (prevFocus) prevFocus.focus(); } catch (e) {}
  }
  async function leave() { // 고른 단어가 있으면 한 번 물어봄
    if (S && S.view === 'check' && S.rows.some(function (r) { return r.on; }) && !(await Utils.ask({ title: '저장하지 않고 닫을까요?', body: '고른 단어가 사라져요.', ok: '닫기', cancel: '계속 보기' }))) return;
    close();
  }
  function frame(title, body, foot) {
    el.innerHTML = '<div class="pw-top"><button type="button" class="icon-btn" data-act="close" aria-label="닫기">' + Icon('x') + '</button><h2 class="pw-title" id="pw-title">' + esc(title) + '</h2></div>' +
      '<div class="pw-body">' + body + '</div>' + (foot ? '<div class="pw-foot">' + foot + '</div>' : '');
  }
  function failView(title, sub) {
    S.view = 'fail';
    frame('사진으로 넣기', '<div class="empty-state pw-mid"><p class="es-title">' + esc(title) + '</p><p class="es-sub">' + esc(sub) + '</p><button type="button" class="btn btn-gold" data-act="retake">다시 찍기</button></div>');
  }

  async function open(opt) {
    prevFocus = document.activeElement;
    close();
    var my = S = Object.assign({ view: 'read', folderId: null, folders: [] }, opt);
    el = document.createElement('div');
    el.className = 'pw'; el.id = 'photo-words'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'pw-title');
    el.addEventListener('click', onClick); el.addEventListener('input', onInput); el.addEventListener('change', onChange);
    document.body.appendChild(el); document.body.style.overflow = 'hidden';
    S.url = URL.createObjectURL(opt.file);
    frame('사진 읽는 중', '<div class="pw-mid"><img class="pw-photo" alt="찍은 사진" src="' + S.url + '"><div class="pw-bar"><i id="pw-bar"></i></div><p class="pw-say" id="pw-say" role="status">사진을 여는 중이에요</p><p class="pw-sub">사진은 이 기기에서만 읽고 저장하지 않아요</p></div>');
    var alive = function () { return S === my && el; };
    var say = function (t, v) { if (!alive()) return; document.getElementById('pw-say').textContent = t; document.getElementById('pw-bar').style.transform = 'scaleX(' + v + ')'; };
    try {
      var img = new Image(); img.src = S.url;
      try { await img.decode(); } catch (e) { if (alive()) failView('이 사진은 열 수 없어요', '카메라로 다시 찍거나 다른 사진을 골라 주세요'); return; }
      say('읽을 준비를 해요. 처음 한 번만 조금 걸려요', 0.05);
      var D = await dict(); if (!alive()) return;
      var res = await PhotoOCR.read(img, function (w) { return D.has(w); }, function (k, v) {
        if (k === 'find') say('글자를 찾고 있어요', 0.2); else if (k === 'read') say('단어를 읽고 있어요', 0.25 + v * 0.7);
      });
      if (!alive()) return;
      var got = pick(res, D); S.D = D; S.all = got.words; S.list = got.list;
      if (!S.all.length) { failView('영어 단어를 못 찾았어요', '글자가 크게 보이게, 밝은 곳에서 가까이 찍어 주세요'); return; }
      S.all.forEach(function (w) { w.sel = got.list && w.main && !w.easy; });
      if (got.list) await toCheck(); else choose();
    } catch (e) {
      try { DB.logError('사진 단어 읽기', e); } catch (_) {}
      if (alive()) failView('사진을 읽지 못했어요', '인터넷 연결을 확인하고 다시 해 주세요');
    }
  }

  // 1) 지문일 때: 모르는 단어만 누르기
  function choose() {
    S.view = 'choose';
    var n = S.all.filter(function (w) { return w.sel; }).length;
    frame('모르는 단어를 누르세요', '<div class="pw-chips">' + S.all.map(function (w, i) {
      return w.easy && !(S.list && w.main) ? '' : '<button type="button" class="pw-chip" data-act="chip" data-i="' + i + '" aria-pressed="' + !!w.sel + '">' + esc(w.word) + '</button>';
    }).join('') + '</div>', '<button type="button" class="btn btn-gold pw-go" data-act="next"' + (n ? '' : ' disabled') + '>' + (n ? n + '개 뜻 보기' : '단어를 골라 주세요') + '</button>');
  }

  // 2) 확인: 단어·뜻 고치기, 겹친 단어 알림
  function placed(r) { // 고른 폴더 기준으로 겹침을 다시 계산
    var w = S.where(r.word), others = w.folders.filter(function (f) { return f.id !== S.folderId; });
    r.mine = w.mine;
    r.here = !!(S.folderId ? w.folders.some(function (f) { return f.id === S.folderId; }) : w.mine);
    r.dup = !r.here && others.length ? others.map(function (f) { return f.name; }) : null;
  }
  async function toCheck() {
    var my = S, sel = S.all.filter(function (w) { return w.sel; });
    if (!sel.length) { choose(); return; }
    await meanings(sel, S.D); if (S !== my || !el) return;
    var old = S.rows || [];
    S.rows = []; // 단어장 꼴로 바꾸면서 같은 말이 될 수 있어 다시 거름
    sel.forEach(function (w) {
      if (S.rows.some(function (r) { return r.word === w.word; })) return;
      var prev = old.find(function (r) { return r.from === w; });
      if (prev) { S.rows.push(prev); return; }
      var r = { from: w, word: w.word, ko: w.ko, src: w.src, raw: w.raw, sure: w.sure };
      placed(r);
      if (r.mine) { r.ko = r.mine.aiKo || r.mine.ko || r.ko; r.src = 'mine'; }
      r.on = !r.here && !r.dup && !!r.ko;
      S.rows.push(r);
    });
    check();
  }
  function note(r) {
    var o = [];
    if (r.here) o.push('<b class="pw-warn">' + (S.folderId ? '이 폴더에 이미 있어요' : '내 단어에 이미 있어요') + '</b>');
    else if (r.dup) o.push('<b class="pw-warn">‘' + esc(r.dup.join('’, ‘')) + '’ 폴더에 있어요</b>');
    if (r.raw) o.push('<b class="pw-warn">사진에서는 ' + esc(r.raw) + '로 읽혔어요</b>');
    else if (!r.sure && !r.mine) o.push('<b class="pw-warn">철자를 확인해 주세요</b>');
    if (!r.ko) o.push('뜻을 못 찾았어요. 적으면 함께 들어가요');
    return o.join('<br>');
  }
  function check() {
    S.view = 'check';
    var dups = S.rows.filter(function (r) { return r.dup; }), off = dups.filter(function (r) { return !r.on; });
    var fold = S.folders.length ? '<label class="pw-fold"><span>넣을 폴더</span><select id="pw-folder">' + '<option value="">폴더 없이</option>' + S.folders.map(function (f) { return '<option value="' + esc(f.id) + '"' + (f.id === S.folderId ? ' selected' : '') + '>' + esc(f.name) + '</option>'; }).join('') + '</select></label>' : '';
    frame('단어와 뜻을 확인하세요', fold +
      (dups.length ? '<div class="pw-dup" role="alert"><span>다른 폴더에 이미 있는 단어가 ' + dups.length + '개 있어요.' + (off.length ? ' 빼 뒀어요.' : ' 이 폴더에도 넣어요.') + '</span><button type="button" class="btn btn-sm" data-act="dup">' + (off.length ? '그래도 넣기' : '다시 빼기') + '</button></div>' : '') +
      '<ul class="pw-rows">' + S.rows.map(function (r, i) {
        return '<li class="pw-row' + (r.on ? '' : ' off') + '" data-i="' + i + '"><label class="pw-tick"><input type="checkbox" data-f="on"' + (r.on ? ' checked' : '') + (r.here ? ' disabled' : '') + ' aria-label="' + esc(r.word) + ' 넣기"></label>' +
          '<input type="text" class="pw-en" data-f="word" value="' + esc(r.word) + '" aria-label="영어 단어" autocapitalize="off" autocorrect="off" autocomplete="off" spellcheck="false" lang="en" maxlength="40"' + (r.here ? ' disabled' : '') + '>' +
          '<span class="pw-src">' + (r.ko && SRC[r.src] || '') + '</span>' +
          '<input type="text" class="pw-ko" data-f="ko" value="' + esc(r.ko) + '" aria-label="뜻" placeholder="뜻 적기" autocomplete="off" maxlength="60"' + (r.here ? ' disabled' : '') + '>' +
          '<div class="pw-note">' + note(r) + '</div></li>';
      }).join('') + '</ul>' +
      '<button type="button" class="btn btn-ghost pw-more" data-act="more">사진 속 다른 단어도 고르기</button>' +
      '<p class="pw-sub">뜻은 단어장과 사전에서 찾아 넣은 거예요. 지문 속 뜻과 다르면 눌러서 고쳐요.<br>기본 사전: 위키낱말사전(CC BY-SA 4.0), 일부 뜻은 AI가 씀</p>', goBtn());
  }
  function goBtn() {
    var n = S.rows.filter(function (r) { return r.on; }).length;
    return '<button type="button" class="btn btn-gold pw-go" data-act="save"' + (n ? '' : ' disabled') + '>' + (n ? n + '개 넣기' : '넣을 단어를 골라 주세요') + '</button>';
  }
  function refresh(i) { // 입력 중인 칸은 건드리지 않고 그 줄의 표시와 아래 버튼만
    var r = S.rows[i], li = el.querySelector('.pw-row[data-i="' + i + '"]');
    li.classList.toggle('off', !r.on); li.querySelector('[data-f="on"]').checked = r.on; li.querySelector('.pw-note').innerHTML = note(r); li.querySelector('.pw-src').textContent = r.ko && SRC[r.src] || '';
    el.querySelector('.pw-foot').innerHTML = goBtn();
  }

  function onInput(ev) {
    var f = ev.target.dataset.f, li = ev.target.closest('.pw-row'); if (!li || (f !== 'word' && f !== 'ko')) return;
    var r = S.rows[+li.dataset.i], had = !!r.ko.trim();
    r[f] = ev.target.value;
    if (f === 'ko') { r.src = 'me'; r.edited = true; if (!r.ko.trim()) r.on = false; else if (!had && !r.dup) r.on = true; refresh(+li.dataset.i); }
  }
  async function onChange(ev) {
    var t = ev.target, my = S;
    if (t.id === 'pw-folder') { S.folderId = t.value || null; S.rows.forEach(function (r) { placed(r); r.on = !r.here && !r.dup && !!r.ko.trim(); }); check(); return; }
    var li = t.closest('.pw-row'); if (!li) return;
    var i = +li.dataset.i, r = S.rows[i];
    if (t.dataset.f === 'on') {
      if (t.checked && !r.ko.trim()) { t.checked = false; li.querySelector('.pw-ko').focus(); Utils.toast('뜻을 먼저 적어 주세요'); return; }
      r.on = t.checked; refresh(i);
    }
    if (t.dataset.f === 'word') { // 철자를 고치면 뜻과 겹침을 다시 찾음
      var w = t.value.trim().toLowerCase().replace(/\s+/g, ' ');
      if (!/^[a-z][a-z' -]*$/.test(w)) { t.value = r.word = r.from.word; Utils.toast('영어 단어만 적을 수 있어요'); return; }
      var m = { word: w, alt: w }; if (!r.edited) await meanings([m], S.D); if (S !== my || !el) return;
      r.word = t.value = m.word || w; r.raw = null; r.sure = true;
      if (!r.edited) { r.ko = m.ko; r.src = m.src; }
      placed(r); r.on = !r.here && !r.dup && !!r.ko.trim();
      li.querySelector('.pw-ko').value = r.ko; refresh(i);
    }
  }
  async function onClick(ev) {
    var b = ev.target.closest('[data-act]'); if (!b || !S) return;
    var act = b.dataset.act;
    if (act === 'close') leave();
    else if (act === 'retake') { var again = S.retake; close(); if (again) again(); }
    else if (act === 'chip') { var w = S.all[+b.dataset.i]; w.sel = !w.sel; var y = el.querySelector('.pw-body').scrollTop; choose(); el.querySelector('.pw-body').scrollTop = y; el.querySelector('.pw-chip[data-i="' + b.dataset.i + '"]').focus({ preventScroll: true }); }
    else if (act === 'next') { b.disabled = true; b.textContent = '뜻을 찾는 중이에요'; toCheck(); }
    else if (act === 'more') choose();
    else if (act === 'dup') { var on = S.rows.some(function (r) { return r.dup && !r.on; }); S.rows.forEach(function (r) { if (r.dup) r.on = on && !!r.ko.trim(); }); check(); }
    else if (act === 'save') {
      var my = S, seen = {}, items = S.rows.filter(function (r) { var k = r.word; if (!r.on || seen[k]) return false; seen[k] = 1; return true; });
      b.disabled = true; b.textContent = '넣는 중이에요';
      try { await S.save(items.map(function (r) { return { word: r.word, ko: r.ko.trim(), src: r.src, mine: r.mine, edited: !!r.edited }; }), S.folderId); if (S === my) close(); }
      catch (e) { try { DB.logError('사진 단어 저장', e); } catch (_) {} if (S === my && el) { el.querySelector('.pw-foot').innerHTML = goBtn(); Utils.toast('저장하지 못했어요. 다시 눌러 주세요'); } }
    }
  }
  if (typeof document !== 'undefined') document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && el && !document.getElementById('ask-sheet')) { e.preventDefault(); leave(); } });

  var api = { open: open, pick: pick, parseDict: parseDict };
  if (typeof window !== 'undefined') window.PhotoWords = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
