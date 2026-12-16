// 단어 파일(window.WM_CORE = [[영어, 뜻, 'Day N'], ...])을 D1에 넣을 SQL로 바꿈
// 사용: node scripts/words-to-sql.mjs <단어 파일.js> [세트 id=core] > words.sql
// 나온 words.sql은 저장소에 올리지 말 것 (.gitignore)
import fs from 'node:fs';
import vm from 'node:vm';
const [file, setId = 'core'] = process.argv.slice(2);
if (!file) { console.error('단어 파일 경로가 필요합니다'); process.exit(2); }
const ctx = { window: {} }; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(file, 'utf8'), ctx);
const list = Object.values(ctx.window).find(Array.isArray) || [];
if (!list.length) { console.error('단어를 찾지 못했습니다'); process.exit(2); }
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const idx = {};
const out = [`DELETE FROM words WHERE set_id = ${q(setId)};`];
for (const w of list) {
  const week = parseInt(String(w[2] || '').replace(/\D/g, ''), 10);
  if (!w[0] || !w[1] || !week) { console.error('건너뜀: ' + JSON.stringify(w)); continue; }
  idx[week] = (idx[week] || 0) + 1;
  out.push(`INSERT INTO words (set_id, week, idx, en, ko) VALUES (${q(setId)}, ${week}, ${idx[week]}, ${q(w[0])}, ${q(w[1])});`);
}
console.log(out.join('\n'));
console.error(`${list.length}개 → 주차 ${Object.keys(idx).length}개 (${Object.entries(idx).map(([k, v]) => k + '주 ' + v).join(', ')})`);
