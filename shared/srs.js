// ── N회독 노선: 간격 반복 암기 (수능 핵심 필수 1,800개) — FSRS-6 기억 모델 (2026-12) ──
// 단어마다 안정도 S(기억률이 90%로 떨어지기까지 날 수)·난이도 D(1~10)를 두고 답할 때마다 갱신
// 다음 복습일 = 기억률이 목표 90%로 떨어지는 날 (= S일 뒤, 최대 365일)
// 채점: 틀림 = 다시(1), 맞혔지만 8초 넘게 걸림 = 어려움(2), 맞힘 = 보통(3). 쉬움(4)은 4지선다 찍기와 구분이 안 돼 안 씀
// 하루 순서: 오늘 돌아온 복습(기억률 낮은 단어부터)을 다 끝내야 새 단어(하루 30개)가 열림
// 저장: students/{id}/srs/{단어키} = {s, d, S, D, L, n, f}
//   s 단계 1~6(S에서 계산, 홈·선생님 화면 호환용) · d 다음 복습일 · L 마지막 복습일 (모두 지역 날짜 일수) · n 복습 횟수 · f 틀린 횟수
//   예전 기록 {s, d}는 upgrade()가 읽을 때 변환 (다음 복습일 d는 그대로 → 전환 날 복습이 몰리지 않음)
// 수능일(settings.suneungDate)이 있으면 다음 복습일이 수능 14일 전을 넘는 단어는 수능 14~7일 전으로 당겨 한 번 더 복습
window.SRS = (function () {
  var INT = [0, 1, 3, 7, 14, 30];   // 예전 방식 단계별 간격 (기록 변환용)
  var GRAD = 6, MASTER = 3, NEW_PER_DAY = 30, MAX_REVIEW = 100;
  var RETAIN = 0.9, MAX_IVL = 365, SLOW_MS = 8000;
  var AGAIN = 1, HARD = 2, GOOD = 3;
  // ts-fsrs 6 기본 매개변수 (w0~w20), 공식은 FSRS-6 (같은 값인지 tests/srs-unit.js에서 ts-fsrs와 비교)
  var W = [0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796,
           1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542];
  var DECAY = -W[20], FACTOR = Math.pow(0.9, 1 / DECAY) - 1, S_MIN = 0.001, S_MAX = 36500;
  // 예전 단계 → 시작 안정도·난이도 (s=6은 예전 '졸업')
  var LEGACY_S = [0, 1, 3, 7, 14, 30, 120], LEGACY_D = [0, 6, 4.5, 3.5, 3, 2.5, 2];

  function clamp(x, a, b) { return Math.min(Math.max(x, a), b); }
  function r2(x, n) { var p = Math.pow(10, n); return Math.round(x * p) / p; }
  function today() { var d = new Date(); return Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 86400000); }
  function dayOf(str) { // 'YYYY-MM-DD' → 지역 날짜 일수 (today()와 같은 기준)
    var m = String(str || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); if (!m) return null;
    return Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000);
  }
  function key(w) { return DB._wordKey(w); }
  function weekOf(w) { var m = String(w[2] || '').match(/Day\s*(\d+)/); return m ? +m[1] : 0; }
  function hash(k) { var h = 0; k = String(k); for (var i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) | 0; return Math.abs(h); }

  // ── FSRS-6 공식 ──
  function forget(elapsed, S) { return elapsed <= 0 ? 1 : Math.pow(1 + FACTOR * elapsed / S, DECAY); }
  function initD(g) { return W[4] - Math.exp((g - 1) * W[5]) + 1; }
  function nextD(D, g) {
    var nd = D + (-W[6] * (g - 3)) * (10 - D) / 9;
    return clamp(W[7] * initD(4) + (1 - W[7]) * nd, 1, 10);
  }
  function recallS(D, S, R, g) {
    return clamp(S * (1 + Math.exp(W[8]) * (11 - D) * Math.pow(S, -W[9]) * (Math.exp((1 - R) * W[10]) - 1) * (g === HARD ? W[15] : 1)), S_MIN, S_MAX);
  }
  function forgetS(D, S, R) {
    var s = W[11] * Math.pow(D, -W[12]) * (Math.pow(S + 1, W[13]) - 1) * Math.exp((1 - R) * W[14]);
    return clamp(Math.min(S, s), S_MIN, S_MAX);
  }
  // 기억 상태 한 단계 (state null = 처음), elapsed = 마지막 복습 뒤 지난 날
  function step(state, g, elapsed) {
    if (!state) return { S: W[g - 1], D: clamp(initD(g), 1, 10) };
    var R = forget(elapsed, state.S);
    return { S: g === AGAIN ? forgetS(state.D, state.S, R) : recallS(state.D, state.S, R, g), D: nextD(state.D, g) };
  }
  function stageOf(S) { return S >= 180 ? 6 : S >= 30 ? 5 : S >= 14 ? 4 : S >= 7 ? 3 : S >= 3 ? 2 : 1; }
  function ivl(S) { return clamp(Math.round(S / FACTOR * (Math.pow(RETAIN, 1 / DECAY) - 1)), 1, MAX_IVL); }

  // 예전 기록 {s, d} → FSRS 기록 (저장은 그 단어를 다시 답할 때). 이미 변환된 기록은 그대로
  function upgrade(e, k, t) {
    if (!e || typeof e.S === 'number') return e;
    t = t || today();
    var s = clamp(+e.s || 1, 1, 6), d = +e.d || t;
    var L = s >= GRAD ? d - 3650 : d - INT[s];
    if (s >= GRAD || d > t + MAX_IVL) {                 // 예전 '졸업'(10년 뒤) → 앞으로 30~59일 사이에 나눠서 다시
      d = t + 30 + (hash(k) % 30); L = Math.min(L, t);
    }
    return { s: s, d: d, S: LEGACY_S[s], D: LEGACY_D[s], L: Math.min(L, t), n: s - 1, f: 0 };
  }
  function grade(correct, ms) { return !correct ? AGAIN : (ms > SLOW_MS ? HARD : GOOD); }
  // 수능 직전 복습 보장: 다음 복습일이 수능 14일 전을 넘으면 수능 14~7일 전으로 당김
  function pull(d, t, exam, k) {
    if (exam == null || t >= exam - 14 || d <= exam - 14) return d;
    return Math.max(t + 1, exam - 14 + (hash(k) % 8));
  }
  function make(st, prev, g, t, d) {
    return { s: stageOf(st.S), d: d, S: r2(st.S, 3), D: r2(st.D, 3), L: t, n: (prev && prev.n || 0) + 1, f: (prev && prev.f || 0) + (g === AGAIN ? 1 : 0) };
  }
  // 복습 답한 뒤 새 상태. g = 등급(1~3) 또는 true/false, opts = {exam: 수능 일수, key}
  function next(e, g, t, opts) {
    t = t || today(); opts = opts || {};
    if (typeof g === 'boolean') g = g ? GOOD : AGAIN;
    var prev = upgrade(e, opts.key, t);
    var st = step(prev ? { S: prev.S, D: prev.D } : null, g, prev ? Math.max(0, t - prev.L) : 0);
    var d = g === AGAIN ? t + 1 : pull(t + ivl(st.S), t, opts.exam, opts.key || '');
    return make(st, prev, g, t, d);
  }
  // 새 단어를 처음 익힌 직후 확인 문제: 기억 상태는 시작, 첫 복습은 내일
  function learn(g, t) { t = t || today(); return make(step(null, g, 0), null, g, t, t + 1); }
  // t일에 이 단어 뜻을 맞힐 확률 (안 배운 단어 0)
  function recall(e, t, k) { var u = upgrade(e, k); return u ? forget(t - u.L, u.S) : 0; }
  function isDue(e, t) { return !!e && e.d <= (t || today()); }

  // 오늘 할 일 계산 (words = 주차 순서 단어 배열)
  function plan(words, srs, dayInfo, t) {
    t = t || today(); srs = srs || {};
    var newDone = (dayInfo && dayInfo.day === t) ? (dayInfo.newDone || 0) : 0;
    var due = [], fresh = [], seen = 0, mastered = 0, frontier = 0;
    var newLeft = Math.max(0, NEW_PER_DAY - newDone);
    for (var i = 0; i < words.length; i++) {
      var w = words[i], k = key(w[0]), e = upgrade(srs[k], k, t);
      if (e) {
        seen++;
        if (e.s >= MASTER) mastered++;
        if (e.d <= t) due.push({ w: w, e: e, r: forget(t - e.L, e.S) });
      } else {
        if (!frontier) frontier = weekOf(w) || 1;
        if (fresh.length < newLeft) fresh.push(w);
      }
    }
    due.sort(function (a, b) { return a.r - b.r; });   // 잊을 위험 큰 단어부터
    return {
      today: t, due: due.slice(0, MAX_REVIEW), dueTotal: due.length,
      fresh: due.length ? [] : fresh,          // 복습이 남아 있으면 새 단어 잠금
      newLeft: fresh.length, newDone: newDone, seen: seen, mastered: mastered,
      total: words.length, frontier: frontier || (weekOf(words[words.length - 1]) || 1),
    };
  }

  // 기존 학생: 퀴즈에서 이미 맞힌 단어는 2단계로 시작, 복습 날짜는 1~7일에 나눠서 (첫날 몰리지 않게)
  function seedFromCorrect(words, correct, t) {
    t = t || today(); var out = {}, n = 0;
    for (var i = 0; i < words.length; i++) {
      var k = key(words[i][0]);
      if (correct && correct[k]) { out[k] = upgrade({ s: 2, d: t + 1 + (n % 7) }, k, t); n++; }
    }
    return out;
  }

  // ── 학부모 리포트 지표 ──
  // 시험일 예상 기억: 지금 상태로 그날 보면 몇 개 기억할지 (이후 복습 없다고 보고 계산, 안 배운 단어 0)
  function forecast(words, srs, day, t) {
    t = t || today(); srs = srs || {}; var sum = 0, seen = 0;
    for (var i = 0; i < words.length; i++) {
      var k = key(words[i][0]), e = srs[k];
      if (e) { seen++; sum += recall(e, Math.max(day, t), k); }
    }
    return { expected: Math.round(sum), total: words.length, seen: seen, pct: words.length ? Math.round(sum / words.length * 100) : 0 };
  }
  // 수능일 예상 기억 (계획대로 하면): 배운 단어는 예정 복습을 하면 목표 90% 근처 유지,
  // 안 배운 단어는 하루 30개 진도로 수능 전까지 배울 수 있는 만큼만 (그 단어도 90%)
  // + 1주 쉬면: 오늘부터 7일 복습을 안 하면 지금 기억하는 단어가 몇 개로 줄어드는지
  function suneungForecast(words, srs, examDay, t) {
    t = t || today(); srs = srs || {};
    var seen = 0, now = 0, week = 0;
    for (var i = 0; i < words.length; i++) {
      var k = key(words[i][0]), e = srs[k];
      if (!e) continue;
      seen++; now += recall(e, t, k); week += recall(e, t + 7, k);
    }
    var left = examDay != null ? Math.max(0, examDay - t - 14) : 0;   // 수능 2주 전까지 새 단어
    var learnable = Math.min(words.length - seen, left * NEW_PER_DAY);
    return {
      total: words.length, seen: seen, daysLeft: examDay != null ? examDay - t : null,
      planned: Math.round((seen + learnable) * RETAIN),
      now: Math.round(now), afterWeekOff: Math.round(week),
    };
  }

  // 주차별 숙달 비율·복습 대기 (노선도·선생님 화면)
  function weekStats(words, srs, t) {
    t = t || today(); srs = srs || {}; var out = {};
    for (var i = 0; i < words.length; i++) {
      var w = words[i], wk = weekOf(w) || 1, k = key(w[0]), e = upgrade(srs[k], k, t);
      var o = out[wk] || (out[wk] = { total: 0, mastered: 0, seen: 0, due: 0 });
      o.total++;
      if (e) { o.seen++; if (e.s >= MASTER) o.mastered++; if (e.d <= t) o.due++; }
    }
    return out;
  }

  // 노선도 HTML: 지금 위치 = 새 단어 진행 주차, 숙달 80%↑ = 지나간 정거장, 복습 대기 있는 주차 = 노란 점
  function routeHtml(words, srs, frontier, t) {
    var st = weekStats(words, srs, t), nums = Object.keys(st).map(Number).sort(function (a, b) { return a - b; });
    if (nums.length < 2) return '';
    var ci = nums.indexOf(frontier), p = ci > 0 ? ci / (nums.length - 1) : 0;
    return '<ol class="route" style="--p:' + p.toFixed(3) + '" aria-label="주차 노선">' + nums.map(function (n) {
      var o = st[n], pct = Math.round(o.mastered / o.total * 100);
      var cls = (n === frontier ? 'cur' : (o.mastered / o.total >= 0.8 ? 'pass' : '')) + (o.due ? ' due' : '');
      return '<li class="' + cls.trim() + '" title="' + n + '주차 · 숙달 ' + pct + '%' + (o.due ? ' · 복습 ' + o.due + '개' : '') + '"><i></i>' + n + '</li>';
    }).join('') + '</ol>';
  }

  return { INT: INT, GRAD: GRAD, MASTER: MASTER, NEW_PER_DAY: NEW_PER_DAY, RETAIN: RETAIN, SLOW_MS: SLOW_MS, W: W,
           AGAIN: AGAIN, HARD: HARD, GOOD: GOOD, today: today, dayOf: dayOf, key: key, weekOf: weekOf,
           step: step, forget: forget, ivl: ivl, upgrade: upgrade, grade: grade, next: next, learn: learn,
           recall: recall, isDue: isDue, plan: plan, seedFromCorrect: seedFromCorrect,
           forecast: forecast, suneungForecast: suneungForecast, weekStats: weekStats, routeHtml: routeHtml };
})();
