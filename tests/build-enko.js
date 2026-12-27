// 사진 등록용 기본 사전 만들기: npm @langle/en-ko (CC BY-SA 4.0) → vendor/dict/enko.txt (단어\t뜻\t출처표시)
//   node tests/build-enko.js <패키지 폴더>     (3번째 칸 a = AI가 쓴 뜻)
const fs = require('fs'), path = require('path');
const dir = process.argv[2];
const src = Object.assign({}, ...['dict-1.json', 'dict-2.json'].map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))));
const HAN = /[\u3400-\u9fff\uf900-\ufaff]/;
const clean = (s) => s.replace(/\((격식|비격식|집합적|문예체|구식|전문 용어)\)\s*/g, '').replace(/\s*[(（]([^()（）]*)[)）]/g, (m, a) => (HAN.test(a) ? '' : m)).replace(/·/g, ', ').replace(/^[\s,;:]+|[\s,;:.]+$/g, '').replace(/\s+/g, ' ');
const out = [];
for (const [w, [senses, from]] of Object.entries(src)) {
  if (!/^[a-z][a-z' -]*[a-z]$/.test(w) || w.split(' ').length > 5) continue;
  const parts = [];
  let len = 0;
  for (const [pos, ko] of senses) {
    if (parts.length && (pos === 'name' || pos === 'suffix' || pos === 'prefix')) continue;
    for (const p of clean(ko).split(/\s*[,;]\s*(?![^(]*\))/)) {
      if (!/[가-힣]/.test(p) || HAN.test(p) || parts.includes(p)) continue;
      if (parts.length && len + p.length > 22) continue;
      if (parts.length >= 4) break;
      parts.push(p); len += p.length + 2;
    }
  }
  if (parts.length) out.push([w, parts.join(', ').slice(0, 60), from === 4 ? 'a' : ''].join('\t').trimEnd());
}
out.sort();
fs.writeFileSync(path.join(__dirname, '..', 'vendor/dict/enko.txt'), out.join('\n') + '\n');
console.log(out.length, '개');
