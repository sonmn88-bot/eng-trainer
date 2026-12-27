// 사진 속 영어 단어 읽기 (이 기기 안에서만, 서버로 사진을 보내지 않음)
//   PhotoOCR.warm()                → 읽기 파일 미리 받기 (처음 한 번 약 10MB, 다음부터는 저장본)
//   PhotoOCR.read(source, known, onStep)  → { w, h, lines: [{ cx, cy, h, words: [{ t: 글자, p: 가장 약한 글자의 확신 }] }] }
//     source = img·canvas, known(단어) = 사전에 있는 단어인지 (사진 방향을 고를 때 씀)
(function () {
  var MAX_SRC = 2200;  // 글자를 잘라 낼 때 쓰는 사진의 긴 변
  var MAX_DET = 1280;  // 글자 자리를 찾을 때 쓰는 긴 변
  var worker = null, seq = 0, waits = {}, ready = null;

  function boot() {
    if (worker) return worker;
    worker = new Worker('shared/ocr-worker.js');
    worker.onmessage = function (ev) {
      var w = waits[ev.data.id]; if (!w) return; delete waits[ev.data.id];
      if (ev.data.error) w.rej(new Error(ev.data.error)); else w.res(ev.data);
    };
    worker.onerror = function (e) { // 일꾼이 통째로 죽으면 기다리던 것 모두 실패 처리하고 다음에 새로 띄움
      Object.keys(waits).forEach(function (k) { waits[k].rej(new Error((e && e.message) || 'worker')); }); waits = {};
      worker = null; ready = null;
    };
    return worker;
  }
  function ask(msg, transfer) {
    return new Promise(function (res, rej) { msg.id = ++seq; waits[msg.id] = { res: res, rej: rej }; boot().postMessage(msg, transfer || []); });
  }
  function warm() {
    if (!ready) ready = ask({ op: 'init' }).catch(function (e) { ready = null; throw e; });
    return ready;
  }
  function canvasOf(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

  // 픽셀 → 모델 입력 (파랑·초록·빨강 순서)
  function tensor(ctx, w, h, mean, std) {
    var d = ctx.getImageData(0, 0, w, h).data, n = w * h, x = new Float32Array(n * 3);
    for (var i = 0; i < n; i++) for (var c = 0; c < 3; c++) x[c * n + i] = (d[i * 4 + (2 - c)] / 255 - mean[c]) / std[c];
    return x;
  }

  // 줄 가운데가 가로를 따라 어떻게 휘는지: 16칸으로 나눠 칸마다 가운데 높이(at)와 보통 두께(h)
  function bendOf(c, w, co, si, u0, bw) {
    var N = 16, lo = [], hi = [], i;
    for (i = 0; i < N; i++) { lo.push(1e9); hi.push(-1e9); }
    c.pts.forEach(function (p) { var a = p % w - c.mx, b = ((p / w) | 0) - c.my, k = Math.min(N - 1, ((a * co + b * si - u0) / bw * N) | 0), v = b * co - a * si; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; });
    if (lo.some(function (v) { return v > 1e8; })) return null;
    var mid = lo.map(function (v, k) { return (v + hi[k]) / 2; }), thick = lo.map(function (v, k) { return hi[k] - v + 1; }).sort(function (a, b) { return a - b; });
    // 부드러운 곡선(3차식)으로 맞춰 봄. 잘 안 맞으면 휜 게 아니라 글자 높낮이가 들쭉날쭉한 손글씨라서 펴지 않음
    var A = [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]], X = mid.map(function (v, k) { var t = (k + 0.5) / N * 2 - 1; return [1, t, t * t, t * t * t]; }), r, j, q;
    X.forEach(function (x, k) { for (r = 0; r < 4; r++) { for (j = 0; j < 4; j++) A[r][j] += x[r] * x[j]; A[r][4] += x[r] * mid[k]; } });
    for (r = 0; r < 4; r++) for (q = 0; q < 4; q++) if (q !== r) { var m = A[q][r] / A[r][r]; for (j = r; j < 5; j++) A[q][j] -= m * A[r][j]; }
    var at = X.map(function (x) { return x.reduce(function (z, v, n) { return z + v * A[n][4] / A[n][n]; }, 0); }), h = thick[Math.floor(N * 0.7)];
    var off = Math.sqrt(at.reduce(function (z, v, k) { return z + (v - mid[k]) * (v - mid[k]); }, 0) / N), range = Math.max.apply(null, at) - Math.min.apply(null, at);
    return off < h * 0.15 && range > h * 0.3 ? { h: h, at: at } : null;
  }

  // 글자 확률 지도 → 기울어진 네모들. 붙어 있는 덩어리마다 방향을 구하고, 짧은 덩어리는 사진 전체 기울기를 따른다
  function boxesOf(map, w, h) {
    var TH = 0.25, seen = new Uint8Array(w * h), stack = new Int32Array(w * h), comps = [];
    for (var s = 0; s < w * h; s++) {
      if (seen[s] || map[s] < TH) continue;
      var top = 0, pts = [], sum = 0; stack[top++] = s; seen[s] = 1;
      while (top) {
        var p = stack[--top]; pts.push(p); sum += map[p];
        var px = p % w, py = (p / w) | 0;
        for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
          var nx = px + dx, ny = py + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          var q = ny * w + nx; if (!seen[q] && map[q] >= TH) { seen[q] = 1; stack[top++] = q; }
        }
      }
      if (pts.length < 12 || sum / pts.length < 0.4) continue;
      var mx = 0, my = 0, xx = 0, yy = 0, xy = 0;
      pts.forEach(function (p) { mx += p % w; my += (p / w) | 0; }); mx /= pts.length; my /= pts.length;
      pts.forEach(function (p) { var a = p % w - mx, b = ((p / w) | 0) - my; xx += a * a; yy += b * b; xy += a * b; });
      comps.push({ pts: pts, mx: mx, my: my, ang: 0.5 * Math.atan2(2 * xy, xx - yy), long: Math.sqrt((xx + yy + Math.hypot(xx - yy, 2 * xy)) / (xx + yy - Math.hypot(xx - yy, 2 * xy) + 1e-6)) });
    }
    var longs = comps.filter(function (c) { return c.long > 5 && Math.abs(c.ang) < 0.8; }).map(function (c) { return c.ang; }).sort(function (a, b) { return a - b; });
    var skew = longs.length ? longs[longs.length >> 1] : 0;
    return comps.map(function (c) {
      var ang = c.long > 5 && Math.abs(c.ang - skew) < 0.25 ? c.ang : skew, co = Math.cos(ang), si = Math.sin(ang);
      var u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
      c.pts.forEach(function (p) { var a = p % w - c.mx, b = ((p / w) | 0) - c.my, u = a * co + b * si, v = b * co - a * si; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v; });
      var bw = u1 - u0 + 1, bh = v1 - v0 + 1, um = (u0 + u1) / 2, vm = (v0 + v1) / 2;
      var bend = bw > bh * 5 ? bendOf(c, w, co, si, u0, bw) : null; // 책 등 쪽처럼 휜 줄
      if (bend) bh = bend.h;
      var g = bw * bh * 1.5 / (2 * (bw + bh)); // 모델은 글자보다 안쪽을 칠하므로 그만큼 넓힘
      return { cx: c.mx + um * co - vm * si, cy: c.my + um * si + vm * co, w: bw + 2 * g, h: bh + 2 * g, ang: ang, bend: bend && bend.at.map(function (v) { return v - vm; }) };
    }).filter(function (b) { return b.h >= 6 && b.w >= 6; });
  }

  // 사진을 시계 방향으로 rot번(90도씩) 돌린 바탕 그림
  function pageOf(src, rot) {
    var sw = src.naturalWidth || src.width, sh = src.naturalHeight || src.height, k = Math.min(1, MAX_SRC / Math.max(sw, sh));
    var w = Math.max(1, Math.round(sw * k)), h = Math.max(1, Math.round(sh * k)), side = rot % 2;
    var c = canvasOf(side ? h : w, side ? w : h), x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high';
    x.translate(c.width / 2, c.height / 2); x.rotate(rot * Math.PI / 2); x.drawImage(src, -w / 2, -h / 2, w, h);
    return c;
  }
  // 글자 자리 찾기 → 바탕 그림 좌표의 네모들
  async function find(page) {
    var W = page.width, H = page.height, dk = Math.min(1, MAX_DET / Math.max(W, H));
    var dw = Math.max(32, Math.round(W * dk / 32) * 32), dh = Math.max(32, Math.round(H * dk / 32) * 32);
    var dc = canvasOf(dw, dh), dctx = dc.getContext('2d', { willReadFrequently: true });
    dctx.imageSmoothingQuality = 'high'; dctx.drawImage(page, 0, 0, dw, dh);
    var x = tensor(dctx, dw, dh, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]);
    var map = (await ask({ op: 'det', x: x, w: dw, h: dh }, [x.buffer])).map, fx = W / dw, fy = H / dh;
    return boxesOf(map, dw, dh).map(function (b) { return { cx: b.cx * fx, cy: b.cy * fy, w: b.w * fx, h: b.h * fy, ang: b.ang, bend: b.bend && b.bend.map(function (v) { return v * fy; }) }; });
  }
  // 네모 하나를 똑바로 세워 읽기 → [{ c: 글자, p: 확신 }]
  async function line(page, b) {
    var rw = Math.min(2400, Math.max(32, Math.round(b.w * 48 / b.h))), pad = Math.max(rw, 160);
    var c = canvasOf(pad, 48), x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#808080'; x.fillRect(0, 0, pad, 48);
    x.imageSmoothingQuality = 'high';
    var part = function (from, to, dv) { // 줄의 가로 from~to 구간을 dv만큼 올려서 그림
      x.save(); x.beginPath(); x.rect(from, 0, to - from, 48); x.clip();
      x.scale(rw / b.w, 48 / b.h); x.translate(b.w / 2, b.h / 2 - dv); x.rotate(-b.ang); x.drawImage(page, -b.cx, -b.cy); x.restore();
    };
    if (!b.bend) part(0, rw, 0);
    else for (var n = b.bend.length * 4, i = 0; i < n; i++) { // 휜 줄은 잘게 나눠 펴서 그림
      var at = Math.max(0, Math.min(b.bend.length - 1, (i + 0.5) / 4 - 0.5)), k = Math.min(b.bend.length - 2, at | 0);
      part(Math.floor(rw * i / n), Math.ceil(rw * (i + 1) / n), b.bend[k] + (b.bend[k + 1] - b.bend[k]) * (at - k));
    }
    var t = tensor(x, pad, 48, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]);
    return (await ask({ op: 'rec', x: t, w: pad, h: 48 }, [t.buffer])).chars;
  }
  function tall(b) { return b.h > b.w * 1.8; }
  // 이 방향이 맞는지: 여기저기서 고른 줄을 읽어 사전에 있는 영어 단어를 셈 (한글 뜻 줄은 방향과 상관없이 못 읽으므로 넉넉히 고름)
  async function score(page, boxes, known) {
    var some = boxes.filter(function (b) { return b.w > b.h * 1.5; }), gap = Math.max(1, some.length / 14), n = 0;
    for (var i = 0; i < some.length; i += gap) {
      (await line(page, some[Math.floor(i)])).map(function (c) { return c.c; }).join('').split(' ').forEach(function (w) { if (/^[a-z]{4,}$/i.test(w) && known(w.toLowerCase())) n++; });
      if (n >= 4) break;
    }
    return n;
  }

  async function read(src, known, onStep) {
    var step = onStep || function () {};
    known = known || function () { return true; };
    step('load', 0); await warm(); step('find', 0);
    var page = pageOf(src, 0), boxes = await find(page);
    // 책상 위 책을 찍으면 사진이 옆으로 누워 있거나 거꾸로일 때가 많음 → 다른 방향도 읽어 보고 나은 쪽을 씀
    var side = boxes.filter(tall).length > boxes.length / 2, best = side ? 0 : await score(page, boxes, known);
    if (boxes.length && best < 3) {
      var turns = side ? [1, 3] : [2];
      for (var r = 0; r < turns.length; r++) {
        var p2 = pageOf(src, turns[r]), b2 = await find(p2), n2 = await score(p2, b2, known);
        if (n2 > best + 1 || (side && n2 > best)) { best = n2; page = p2; boxes = b2; }
      }
    }
    var lines = [], W = page.width, H = page.height;
    for (var i = 0; i < boxes.length; i++) {
      step('read', i / boxes.length);
      var b = boxes[i]; if (tall(b)) continue;
      var words = [], cur = null;
      (await line(page, b)).forEach(function (c) {
        if (c.c === ' ') { cur = null; return; }
        if (!cur) { cur = { t: '', p: 1 }; words.push(cur); }
        cur.t += c.c; cur.p = Math.min(cur.p, c.p);
      });
      if (words.length) lines.push({ cx: b.cx, cy: b.cy, h: b.h, words: words });
    }
    step('read', 1);
    // 위에서 아래, 같은 높이면 왼쪽부터
    lines.sort(function (a, b) { return Math.abs(a.cy - b.cy) < Math.min(a.h, b.h) * 0.5 ? a.cx - b.cx : a.cy - b.cy; });
    return { w: W, h: H, lines: lines };
  }
  window.PhotoOCR = { warm: warm, read: read };
})();
