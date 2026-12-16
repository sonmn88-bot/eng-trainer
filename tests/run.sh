#!/usr/bin/env bash
# 배포 전 점검: 정적 검사 + Firebase 에뮬레이터 실동작 검사 (운영 DB는 건드리지 않음)
# 사용법: bash tests/run.sh          (정적 검사만: node tests/static-check.js)
# 필요: node, python3, java(에뮬레이터), playwright(npm i -g playwright 또는 미리 설치된 것)
set -euo pipefail
cd "$(dirname "$0")/.."

node tests/static-check.js
node tests/worker-audio.mjs
node tests/roster-unit.js
node --no-warnings tests/worker-words.mjs

# 복습 기억 모델(FSRS-6) 검사: ts-fsrs 같은 버전 사본과 값 비교 (처음 한 번만 받음)
FS=tests/.cache/ts-fsrs
if [ ! -f "$FS/package/dist/index.umd.js" ]; then
  mkdir -p "$FS"
  (cd "$FS" && npm pack ts-fsrs@6.0.1 --silent >/dev/null && tar xzf ts-fsrs-6.0.1.tgz && rm -f ts-fsrs-6.0.1.tgz)
fi
node tests/srs-unit.js "$FS/package/dist/index.umd.js"

# 앱이 CDN에서 받는 Firebase SDK를 같은 버전 로컬 사본으로 연결 (처음 한 번만 받음)
CACHE=tests/.cache/firebase
if [ ! -f "$CACHE/package/firebase-app.js" ]; then
  mkdir -p "$CACHE"
  (cd "$CACHE" && npm pack firebase@10.12.0 --silent >/dev/null && tar xzf firebase-10.12.0.tgz && rm -f firebase-10.12.0.tgz)
fi
export FIREBASE_SDK_DIR="$PWD/$CACHE/package"
# 시험지 PDF 변환 도구(html2pdf.js, 앱은 cdnjs에서 받음)도 같은 버전 로컬 사본으로
H2P=tests/.cache/html2pdf
if [ ! -f "$H2P/package/dist/html2pdf.bundle.min.js" ]; then
  mkdir -p "$H2P"
  (cd "$H2P" && npm pack html2pdf.js@0.10.1 --silent >/dev/null && tar xzf html2pdf.js-0.10.1.tgz && rm -f html2pdf.js-0.10.1.tgz)
fi
export H2P_FILE="$PWD/$H2P/package/dist/html2pdf.bundle.min.js"

# 수능 핵심 필수는 저장소에 없음(서버 전용) → 검사 동안만 git 기록의 v3를 임시로 꺼내 씀 (.gitignore, 끝나면 지움)
CORE_TMP=""
if [ ! -f data/words/core-essential.js ]; then
  git show "${CORE_REV:-cc0fa2c}:data/words/core-essential.js" > data/words/core-essential.js
  CORE_TMP=data/words/core-essential.js
fi

PORT="${PORT:-8799}"
python3 -m http.server "$PORT" >/dev/null 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null || true; [ -n "$CORE_TMP" ] && rm -f "$CORE_TMP"' EXIT
export BASE_URL="http://localhost:$PORT"

npx -y firebase-tools@13.29.1 emulators:exec --only auth,database --project eng-trainer-65cac "node tests/rules-roster.js && node tests/e2e.js"
