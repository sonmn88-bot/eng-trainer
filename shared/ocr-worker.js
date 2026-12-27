// 사진 속 글자 읽기 — 계산만 맡는 일꾼 (화면이 멈추지 않게 따로 돌림). 사진은 이 기기를 벗어나지 않는다.
// 모델: PP-OCRv6 tiny (Apache-2.0), 실행기: onnxruntime-web (MIT). 파일은 vendor/ocr/ 에 있음.
importScripts('../vendor/ocr/ort.wasm.min.js');
var BASE = new URL('../vendor/ocr/', self.location.href).href;
ort.env.wasm.wasmPaths = BASE;
ort.env.wasm.numThreads = 1; // GitHub Pages는 여러 스레드에 필요한 헤더를 못 줌
var det = null, rec = null, chars = null;

async function init() {
  if (rec) return;
  var opt = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
  var dict = await fetch(BASE + 'dict.txt').then(function (r) { if (!r.ok) throw new Error('dict'); return r.text(); });
  chars = [''].concat(dict.split('\n'), [' ']); // 0번 = 빈칸(CTC), 맨 끝 = 띄어쓰기
  det = await ort.InferenceSession.create(BASE + 'det.onnx', opt);
  rec = await ort.InferenceSession.create(BASE + 'rec.onnx', opt);
}

// 줄 하나의 결과 → 글자와 확신(0~1). 글자 사이에 띄어쓰기일 가능성이 꽤 있으면 띄운다(작은 모델이 자주 붙여 씀)
function decode(data, T, C) {
  var out = [], prev = 0, spaceMax = 0;
  for (var t = 0; t < T; t++) {
    var o = t * C, best = 0, bv = data[o];
    for (var c = 1; c < C; c++) { if (data[o + c] > bv) { bv = data[o + c]; best = c; } }
    if (best !== C - 1 && data[o + C - 1] > spaceMax) spaceMax = data[o + C - 1];
    if (best && best !== prev) {
      if (out.length && best !== C - 1 && spaceMax > 0.2 && out[out.length - 1].c !== ' ') out.push({ c: ' ', p: spaceMax });
      out.push({ c: chars[best] || '', p: bv });
      spaceMax = 0;
    }
    prev = best;
  }
  return out;
}

self.onmessage = async function (ev) {
  var m = ev.data;
  try {
    if (m.op === 'init') { await init(); self.postMessage({ id: m.id }); return; }
    await init();
    if (m.op === 'det') {
      var r = await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', m.x, [1, 3, m.h, m.w]) });
      var p = r[det.outputNames[0]].data; p = new Float32Array(p);
      self.postMessage({ id: m.id, map: p }, [p.buffer]);
    } else if (m.op === 'rec') {
      var q = await rec.run({ [rec.inputNames[0]]: new ort.Tensor('float32', m.x, [1, 3, m.h, m.w]) });
      var o = q[rec.outputNames[0]];
      self.postMessage({ id: m.id, chars: decode(o.data, o.dims[1], o.dims[2]) });
    }
  } catch (e) { self.postMessage({ id: m.id, error: String((e && e.message) || e) }); }
};
