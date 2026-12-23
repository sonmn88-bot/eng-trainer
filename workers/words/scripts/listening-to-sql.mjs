// 듣기 문항·대본 원본(저장소 밖)을 D1 blob 표에 넣을 SQL로 바꿈. 화면은 /data?name=listen-{회차 id}로 받음 (로그인 필요)
// 사용: node scripts/listening-to-sql.mjs <듣기 원본 폴더> > listening.sql   (나온 SQL은 저장소에 올리지 말 것)
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const src = process.argv[2];
if (!src) { console.error('원본 폴더 경로가 필요합니다'); process.exit(2); }
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ctx = { window: {} }; vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/_index.js'), 'utf8'), ctx);
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const PART = 20000; // data-to-sql.mjs와 같은 조각 크기 (SQL 한 문장 100KB 아래)
const out = [];
for (const c of ctx.window.LISTENING_CATALOG) {
  const name = 'listen-' + c.id;
  if (!/^[a-z0-9_-]{1,20}$/.test(name)) { console.error('서버가 받지 않는 이름: ' + name); process.exit(2); }
  const list = JSON.parse(fs.readFileSync(path.join(src, c.metaFile), 'utf8'));
  if (list.length !== c.total) { console.error(`문항 수 다름: ${c.id} ${list.length} != ${c.total}`); process.exit(2); }
  const body = JSON.stringify(list);
  out.push(`DELETE FROM blob WHERE name = ${q(name)};`);
  for (let i = 0, part = 1; i < body.length; i += PART, part++) out.push(`INSERT INTO blob (name, part, body) VALUES (${q(name)}, ${part}, ${q(body.slice(i, i + PART))});`);
  console.error(`${name}: ${list.length}문항`);
}
console.log(out.join('\n'));
