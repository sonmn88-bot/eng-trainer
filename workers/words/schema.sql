-- 단어 잠금 서버 DB (Cloudflare D1). 만들기: npx wrangler d1 execute eng-trainer-words --remote --file=schema.sql
CREATE TABLE IF NOT EXISTS words (set_id TEXT NOT NULL, week INTEGER NOT NULL, idx INTEGER NOT NULL, en TEXT NOT NULL, ko TEXT NOT NULL, PRIMARY KEY (set_id, week, idx));
-- 학생별 진행: unlocked = 열린 가장 높은 주차, full_ok/cum_ok = 그 주 시험 통과 여부, pending = 다시 풀 오답(JSON)
CREATE TABLE IF NOT EXISTS gate (sid TEXT NOT NULL, set_id TEXT NOT NULL, unlocked INTEGER NOT NULL DEFAULT 1,
  full_ok INTEGER NOT NULL DEFAULT 0, cum_ok INTEGER NOT NULL DEFAULT 0, pending TEXT,
  max_wrong INTEGER, cum_pass INTEGER, fails INTEGER NOT NULL DEFAULT 0, updated INTEGER, PRIMARY KEY (sid, set_id));
CREATE TABLE IF NOT EXISTS session (id TEXT PRIMARY KEY, sid TEXT NOT NULL, set_id TEXT NOT NULL, week INTEGER NOT NULL,
  kind TEXT NOT NULL, items TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS session_sid ON session (sid, set_id, kind, created);
CREATE TABLE IF NOT EXISTS attempt (id INTEGER PRIMARY KEY AUTOINCREMENT, sid TEXT NOT NULL, set_id TEXT NOT NULL, week INTEGER NOT NULL,
  kind TEXT NOT NULL, total INTEGER NOT NULL, correct INTEGER NOT NULL, passed INTEGER NOT NULL, wrong TEXT, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS attempt_sid ON attempt (sid, set_id, at);
-- 틀린 적 있는 단어 (누적 복습에서 먼저 냄)
CREATE TABLE IF NOT EXISTS miss (sid TEXT NOT NULL, set_id TEXT NOT NULL, en TEXT NOT NULL, n INTEGER NOT NULL, last INTEGER NOT NULL, PRIMARY KEY (sid, set_id, en));
-- 잠금 없는 단어장(로그인만 하면 전부): 원래 파일의 한 줄([영어, 뜻, ...])을 JSON 그대로
CREATE TABLE IF NOT EXISTS set_rows (set_id TEXT NOT NULL, idx INTEGER NOT NULL, row TEXT NOT NULL, PRIMARY KEY (set_id, idx));
-- 예문·연상법·혼동 단어쌍 같은 덩어리 자료: JSON을 조각(part)으로 나눠 저장 (SQL 한 문장 100KB 제한)
CREATE TABLE IF NOT EXISTS blob (name TEXT NOT NULL, part INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (name, part));
-- 내 단어 예문(AI가 만든 것, 단어+뜻마다 하나)과 하루 사용 횟수 (day = UTC 날짜 번호, who = 예문 'all'·'u:'+로그인 uid, 오답 분석 'fb'·'f:'+로그인 uid)
CREATE TABLE IF NOT EXISTS example (en TEXT NOT NULL, ko TEXT NOT NULL, ex_en TEXT NOT NULL, ex_ko TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (en, ko));
CREATE TABLE IF NOT EXISTS ai_use (day INTEGER NOT NULL, who TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, who));
