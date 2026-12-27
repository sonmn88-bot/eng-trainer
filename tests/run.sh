#!/usr/bin/env bash
# 배포 전 점검: 정적 검사 + Firebase 에뮬레이터 실동작 검사 (운영 DB는 건드리지 않음)
# 한 묶음만: ONLY=photo bash tests/run.sh (e2e.js 맨 아래 이름)
# 사용법: bash tests/run.sh          (정적 검사만: node tests/static-check.js)
# 필요: node, python3, java(에뮬레이터), playwright(npm i -g playwright 또는 미리 설치된 것)
set -euo pipefail
cd "$(dirname "$0")/.."

node tests/static-check.js
node tests/worker-audio.mjs
node tests/roster-unit.js
node tests/photo-words-unit.js
node tests/pick-note-unit.js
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

# 단어 파일(수능 핵심 필수·나머지 단어장·예문 등)은 저장소에 없음(서버 전용, 저작권)
# → 검사 동안만 저장소 밖 원본(WORDS_SRC, 기본 ../eng-trainer-private/words)을 data/words/에 잠깐 복사 (.gitignore, 끝나면 지움)
#   원본 폴더가 없으면 git 기록에서 꺼냄 (수능 핵심 필수 v3 = CORE_REV, 나머지 = WORDS_REV)
WORDS_SRC="${WORDS_SRC:-$PWD/../eng-trainer-private/words}"
WORDS_TMP=""
for f in core-essential wm-basic wm-hyper1000 wm-suneung2000 wm-edu ebs-voca-intro ebs-voca-basic ebs-voca-adv \
         examples examples-extra ebs-examples-intro ebs-examples-basic mnemonics confuse-pairs; do
  t="data/words/$f.js"
  [ -f "$t" ] && continue
  if [ -f "$WORDS_SRC/$f.js" ]; then cp "$WORDS_SRC/$f.js" "$t"
  elif [ "$f" = core-essential ]; then git show "${CORE_REV:-cc0fa2c}:$t" > "$t"
  else git show "${WORDS_REV:-403f590}:$t" > "$t"
  fi
  WORDS_TMP="$WORDS_TMP $t"
done
# 듣기 자료도 서버 전용 → 같은 방식 (LISTEN_SRC, 없으면 git 기록 LISTEN_REV)
LISTEN_SRC="${LISTEN_SRC:-$PWD/../eng-trainer-private/listening}"
LISTEN_REV="${LISTEN_REV:-e40072f}"
mkdir -p data/listening
for f in $(git ls-tree -r --name-only "$LISTEN_REV" data/listening); do
  [ -f "$f" ] && continue
  if [ -f "$LISTEN_SRC/${f##*/}" ]; then cp "$LISTEN_SRC/${f##*/}" "$f"; else git show "$LISTEN_REV:$f" > "$f"; fi
  WORDS_TMP="$WORDS_TMP $f"
done
export WORDS_TMP

PORT="${PORT:-8799}"
python3 -m http.server "$PORT" >/dev/null 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null || true; [ -n "$WORDS_TMP" ] && rm -f $WORDS_TMP' EXIT
export BASE_URL="http://localhost:$PORT"

npx -y firebase-tools@13.29.1 emulators:exec --only auth,database --project eng-trainer-65cac "node tests/rules-roster.js && node tests/rules-students.js && node tests/e2e.js"
