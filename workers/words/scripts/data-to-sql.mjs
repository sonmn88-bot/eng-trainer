// 잠금 없는 단어장 + 예문·연상법·혼동 단어쌍 원본(저장소 밖)을 D1에 넣을 SQL로 바꿈
// 사용: node scripts/data-to-sql.mjs <원본 폴더> > data.sql   (나온 SQL은 저장소에 올리지 말 것)
// 단어장 목록(세트 id ↔ 파일)은 저장소의 data/_index.js에서 읽음. 수능 핵심 필수(core)는 words-to-sql.mjs로 따로.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const src = process.argv[2];
if (!src) { console.error('원본 폴더 경로가 필요합니다'); process.exit(2); }
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

// 서버에서 주는 잠금 없는 단어장 (shared/words.js의 SERVER와 같게)
export const OPEN_SETS = ['wm-basic', 'wm-hyper', 'wm-suneung', 'wm-edu', 'ebs-intro', 'ebs-basic', 'ebs-adv'];
// 덩어리 자료: 이름 → 원본 파일 (shared/words.js의 DATA 순서와 같게)
export const DATA = { mnemonics: 'mnemonics.js', examples: 'examples.js', 'examples-extra': 'examples-extra.js',
  'ebs-examples-intro': 'ebs-examples-intro.js', 'ebs-examples-basic': 'ebs-examples-basic.js', 'confuse-pairs': 'confuse-pairs.js' };

const run = (file) => { const ctx = { window: {} }; ctx.window.window = ctx.window; vm.createContext(ctx); vm.runInContext(fs.readFileSync(file, 'utf8'), ctx); return ctx.window; };
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const catalog = run(path.join(ROOT, 'data/_index.js')).WORD_CATALOG;
const out = [];

for (const id of OPEN_SETS) {
  const info = catalog.find((c) => c.id === id);
  if (!info) { console.error('목록에 없는 세트: ' + id); process.exit(2); }
  const list = run(path.join(src, info.file))[info.varName];
  if (!Array.isArray(list) || !list.length) { console.error('단어를 찾지 못함: ' + info.file); process.exit(2); }
  out.push(`DELETE FROM set_rows WHERE set_id = ${q(id)};`);
  list.forEach((w, i) => out.push(`INSERT INTO set_rows (set_id, idx, row) VALUES (${q(id)}, ${i + 1}, ${q(JSON.stringify(w))});`));
  console.error(`${id}: ${list.length}개 (${info.file}, 목록 wordCount ${info.wordCount})`);
}

const PART = 20000; // 글자 수 (한글 3바이트 → 한 문장 100KB 아래)
for (const [name, file] of Object.entries(DATA)) {
  const g = run(path.join(src, file));
  const vals = Object.values(g).filter((v) => v !== g);
  if (vals.length !== 1) { console.error('자료를 하나로 못 찾음: ' + file); process.exit(2); }
  const body = JSON.stringify(vals[0]);
  out.push(`DELETE FROM blob WHERE name = ${q(name)};`);
  for (let i = 0, part = 1; i < body.length; i += PART, part++) out.push(`INSERT INTO blob (name, part, body) VALUES (${q(name)}, ${part}, ${q(body.slice(i, i + PART))});`);
  console.error(`${name}: ${Array.isArray(vals[0]) ? vals[0].length + '개' : Object.keys(vals[0]).length + '개 항목'} (${Math.ceil(body.length / PART)}조각)`);
}
console.log(out.join('\n'));
