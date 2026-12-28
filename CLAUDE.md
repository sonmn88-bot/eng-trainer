# English Trainer (eng-trainer)

수능 영어 단어 학습 웹앱. 선생님(관리자) 1명 + 수강 학생들이 실제로 사용 중.
- 배포: GitHub Pages (`main` 브랜치) → https://sonmn88-bot.github.io/eng-trainer
- 데이터: Firebase Realtime Database (`eng-trainer-65cac`)
- 스택: 순수 HTML/CSS/JS (빌드 없음)

## 로그인·보안 (2026-11 적용)
- Firebase Auth(이메일/비밀번호). 학생: 이름 → `loginIndex/{이름키}` → 내부 이메일 `{학생ID}[.v버전]@students.eng-trainer.app`. 선생님: `teacher@eng-trainer.app`, 관리자는 `admins/{uid}: true`
- DB 규칙 `database.rules.json`: 학생은 `students/{id}/uid`가 자기 uid인 데이터만, 관리자는 전체. 공개 읽기는 `loginIndex/{이름키}` 한 건 조회만(로그인 전 이름→학생ID 찾기). `settings` 등 나머지는 로그인 필요(2026-12). 로그인 전 화면은 `getSettings`가 기본값(수능일만 이 기기에 적어 둔 `suneung_date`)을 주고 `showMain`에서 다시 읽은 뒤 `renderDday`
- 규칙 배포: `npx firebase-tools deploy --only database --project eng-trainer-65cac` (규칙 바꾸면 에뮬레이터로 먼저 검증)
- 첫 입장(계정 없음·비번 초기화)은 선생님이 만든 1회용 입장 코드 필요: `invites/{id}`(관리자만) ↔ 학생이 `students/{id}/uid`와 `claims/{id}`={uid,code}를 한 번에 써야 규칙 통과, 이메일도 정확히 일치해야 함 (2026-12). 규칙과 화면은 같이 배포할 것(따로 올리면 첫 입장 깨짐)
- `students/{id}`는 관리자만 쓰기. 학생은 학습 칸(lastSeen·sessionToken·lastActive·studyTime·streak·weakWords·correctWords·srs·srsDay·srsInit, 첫 입장 때 password 지우기·같은 loginKey)만. 새 학생 쓰기 칸을 만들면 규칙에 그 칸을 추가
- 선생님 화면은 학생이 쓸 수 있는 글자를 그릴 때 `escHtml`로 감싸고, 결과·프로필 등은 teacher.html 맨 앞 래퍼가 태그·따옴표를 전각으로 바꿔 받음. 검사: `tests/rules-students.js`
- 비밀번호는 DB에 저장하지 않음. 학생 비번 초기화는 `DB.resetStudentLogin` (다음 입장 때 학생이 새로 만듦)
- 새 학생 데이터 경로를 만들면 `database.rules.json`에 `$sid` 소유자 규칙을 꼭 추가 (안 하면 관리자만 접근 가능)

- 앱 버전: `shared/utils.js` 맨 위 `window.APP_VERSION`. main에 배포할 때마다 올릴 것(기능 추가 = 가운데 자리, 고침만 = 끝자리). 학생 홈 맨 아래(`#app-ver`)·선생님 설정에 표시

## 파일 구조
- `index.html` 메인·로그인, `vocab.html` 단어 학습, `teacher.html` 선생님 대시보드, `listening.html` 듣기
- `shared/` 공통: `db.js`(Firebase), `utils.js`, `theme.css`
- `vendor/` 밖에서 가져온 파일(사진 읽기·기본 사전, 출처와 라이선스는 `vendor/README.md`)
- `data/_index.js` 단어 데이터 목록, `data/words/*.js` 단어 세트(core-essential, confuse-pairs 등), `data/listening/`
- 듣기 문항·대본은 서버(D1 blob `listen-{회차}`)에만, 로그인해야 받음(`Words.listening`). 원본은 저장소 밖 `eng-trainer-private/listening`, 넣기 = `workers/words/scripts/listening-to-sql.mjs`. 음원은 `eng-trainer-audio` Worker(비공개 R2) — 저장소·공개 주소에 두지 말 것
- `sw.js` 서비스 워커(https에서만 등록): 앱 파일은 네트워크 우선이라 배포 즉시 반영. `data/words`·`data/listening`은 저장본 먼저(다음 방문에 갱신) → 단어 파일 구조를 크게 바꾸면 `sw.js`의 `CACHE` 이름(et-v1→v2)도 올릴 것
- `review.html` + `shared/srs.js` **N회독 노선**(간격 반복, 수능핵심필수): 단계 1→6, 맞히면 1·3·7·14·30일 뒤, 틀리면 1단계·내일. 숙달=3단계↑. 복습을 다 끝내야 새 단어(하루 30개) 열림. 저장 `students/{id}/srs/{단어키}={s,d}`, `srsDay={day,newDone}`, `srsInit`(기존 학생은 첫 입장 때 맞힌 단어를 2단계로 시작). 홈 첫 카드(`renderSrsCard`)가 주 버튼, 선생님 학생 목록에 숙달·밀린 복습 표시
- 시험지 메일: 선생님 시험 탭 '메일로 보내기' → 한→영·영→한 시험지 PDF(html2pdf.js 0.10.1, cdnjs) → 선생님이 만든 Google Apps Script 웹 앱(받는 사람=스크립트 주인)으로 POST(no-cors). 주소·토큰은 `teacherConfig/mailHook`(관리자만). 설정 탭 '시험지 메일 연결'에서 코드 복사·주소 저장. 메일 주소는 어디에도 저장 안 함
- 학생 홈 구성(2026-12 정리): 맨 위 한 줄(`.home-top`: D-day·목표 등급 / 골드·연속 출석, 로그인 후 제목·명언·인사 숨김) → 공지 → 노선 카드(초록 주 버튼은 이것 하나) + 바로 아래 한 줄 목록(`#todo-list`: 해금 시험·이번 주 범위·시험 일정·선생님 추천·복습 알림·북마크 복습) → 내 단어장(`#set-prog`, 단어 서버 `GET /progress` = gate 기록 있는 단어장만, 기록을 새로 만들지 않음) → 접기(미션·주간 목표·취약·MVP·프로필). 새 알림은 배너로 쌓지 말고 `#todo-list` 한 줄로
- 단어장 주차 화면의 잠긴 주차: 다음에 열릴 주차 한 장(`wk-lock-N`) + 나머지 한 줄(`wk-lock-rest`). 선생님 학생 탭에는 학생 × 단어장 진도 표(`#gate-ov`)
- `tests/` 배포 전 검사 (`bash tests/run.sh`), 분석 차트는 `teacher.html` 진도 탭(`renderCharts`)
## 내 단어: 폴더 + 사진으로 넣기 (2026-12, v2.8.0)
- 폴더는 `folders/{학생}/{fid}`에 `kind:'my'`로 저장(북마크 폴더와 같은 자리 → DB 규칙 그대로). `DB.getFolders`는 북마크 폴더만, `DB.getAllFolders`가 둘을 갈라 줌. 단어가 든 폴더는 단어 쪽 `myWords/{학생}/{키}/folders/{fid}: true` (한 단어가 여러 폴더 가능). 폴더를 지워도 단어는 남음
- 사진 읽기는 **기기 안에서만**: `shared/ocr.js`(자리 찾기·휜 줄 펴기·방향 고르기) + `shared/ocr-worker.js`(계산) + `vendor/ocr/`(PP-OCRv6 tiny, 처음 한 번 약 10MB, `sw.js`의 `KEEP`에 보관). 한글은 못 읽음(한자 부스러기로 나와서 버림). 사진을 서버로 보내거나 저장하지 말 것
- `shared/photo-words.js`: 읽은 글자 → 단어 고르기(`pick`: 단어장은 표제어 자동 선택, 지문은 눌러서 고르기) → 뜻(단어 서버 `POST /lookup` 먼저, 없으면 `vendor/dict/enko.txt`) → 확인 화면 → 저장. 뜻 출처는 `koSrc`(book·dict·ai·mine·me)
- `/lookup`은 뜻만 주고 단어장·주차는 안 알려 줌. 워커를 배포하지 않아도 앱은 기본 사전으로 동작
- 겹침 알림 기준은 `myWordWhere`(내 단어 폴더 + 북마크 폴더). 다른 폴더에 있으면 기본으로 빼 두고 '그래도 넣기'
- **예문** (v2.9.0): `Words.example(단어, 뜻)` → 단어 서버 `POST /example`(`workers/words/src/example.js`) → Workers AI. 만든 것은 D1 `example`에 (단어, 뜻)마다 하나 저장해 모든 학생이 다시 씀. 화면에서 AI 주소를 직접 부르지 말 것(열쇠가 없어 늘 실패하고, 넣으면 공개됨)
- 예문 비용: 하루 10,000뉴런 무료(계정 전체 합산, 한국 오전 9시에 다시 참). 학생 한 명 30번·전체 400번(`AI_PER_DAY`)에서 막음. 모델은 `AI_MODEL`. 모델·지시문을 바꾸면 `workers/words/scripts/try-examples.js`로 단어 24개를 먼저 시험
- **오답 분석** (v2.10.0): 타이핑 퀴즈 결과 '분석 받기' → `Words.feedback(틀린 것)` → `POST /feedback`(`workers/words/src/feedback.js`). 쓴 답 10개까지만 보내고 저장 안 함. '철자가 비슷한 단어와 헷갈림'은 서버가 단어 표에서 찾고(`lookAlike`), 나머지는 AI가 종류만 고름(`classify`). 문장·조언은 화면의 정해진 틀(`aiFeedbackHtml`) — AI가 문장을 쓰게 하지 말 것(첫 시험에서 틀린 뜻으로 외우라는 말·빠진 단어가 나옴). 학생 10번·전체 100번(`AI_FB_PER_DAY`), 예문과 합쳐 최대 약 5,700뉴런. 지시문·모델을 바꾸면 `scripts/try-feedback.js`로 시험
- **고른 오답 풀이** (v2.11.0): 4지선다 결과·오답 노트와 해금 시험 결과에 고른 뜻이 어떤 단어의 뜻인지(‘채택하다’ (adopt의 뜻)) 바로 보여 줌. AI 안 부름. 묶음·문구는 `shared/pick-note.js` 한 곳(철자 비교는 `feedback.js`도 같이 씀) — 찍은 답도 섞이니 단정하는 말을 쓰지 말 것. 해금 시험은 `/submit` 답의 `wrong`에 고른 뜻을 붙임(제출 뒤에만, 시간 넘긴 제출은 안 붙임). 검사: `node tests/pick-note-unit.js`, `ONLY=pick bash tests/run.sh`
- **틀리면 다시 고르기** (v2.12.0): 4지선다 연습만. 첫 답이 틀리면 정답 대신 고른 뜻이 어떤 단어의 뜻인지 힌트(`#choice-fb`)를 보여 주고 남은 3개에서 한 번 더(`choice.retryAt`), 또 틀리면 정답 표시. 점수·`results`·취약 단어·XP·콤보는 첫 답에서만 처리하고 두 번째 답은 아무것도 저장하지 말 것. 힌트는 단어 위 빈자리에 겹쳐 띄움(보기 단추가 밀리면 잘못 누름). 해금 시험·타이핑 퀴즈에는 없음. 검사: `ONLY=retry bash tests/run.sh`
- 저장된 예문이 없으면 단어장 예문 중 해석에 그 뜻이 나오는 것만 보여 줌(`Words.bookExample`, `shared/ko-fit.js`를 화면·서버가 같이 씀). 사진으로 한꺼번에 넣을 때는 AI를 부르지 않음. 뜻을 바꾸면 예전 예문은 지움
- 검사: `node tests/photo-words-unit.js`, `ONLY=example bash tests/run.sh`, `ONLY=feedback bash tests/run.sh`, `ONLY=photo bash tests/run.sh`(사진은 `tests/fixtures/`)

## 수능 핵심 필수 단어장 (2026-11 리뉴얼)
- `data/words/core-essential.js`(저장소에 없음, 단어 서버에만): 1,826개 · 12주 · 1~10주차 150개, 11·12주차 163개(2026-12-28에 기출 단어 26개를 뒤에 더함, 기존 단어의 주차·순서는 그대로) · `Day N` = 주차. 1주차가 가장 중요(S등급), 주 안에서는 알파벳순. 이전 버전(2,283개·알파벳순 16주)은 `data/archive/core-essential-v1.js`
- 개수를 바꾸면 `data/_index.js`의 `wordCount`·`totalWords`·`desc`도 같이 고칠 것 (목록 화면이 `wordCount`를 씀)
- 학생 북마크·내 단어·학습기록은 단어 문자열 기준이라 단어장을 바꿔도 유지됨 (북마크 화면은 단어장 소속과 무관하게 표시)
- 선생님 '이번 주 시험 범위'는 (단어장, 주차)로 저장됨 → 주차 구성을 바꾸면 시험 범위를 다시 지정해야 함

## 사용 실태 (우선순위 판단 기준)
- 기기: 폰 > 아이패드 > 갤럭시탭 → 모바일 우선
- 거의 단어 학습 전용. 주 150개 수능핵심필수 암기, 북마크로 다시 보기, 내 단어 등록
- 듣기·약점/복습·상점(골드)은 거의 안 씀 → 크게 손대지 말 것
- 디자인: speak-daily와 같은 노선도 라이트(2026-11 전환, 기본 라이트·다크는 초록 계열). 기준은 `DESIGN.md`

## 필수 코딩 규칙 (예외 없음)
1. JS 문자열 안 HTML 닫는 태그는 반드시 이스케이프: `<\/script>` `<\/body>` `<\/html>`
2. 수정 후 `<script>` 열림/닫힘 개수 일치 확인
3. `<!DOCTYPE>` 앞이나 `<script>` 밖에 코드가 노출되지 않게
4. 수정한 JS는 `node --check`로 문법 검사 (HTML 안 스크립트는 추출해서 검사)
5. 새 함수는 정의 위치·스코프 확인, 정의 전 참조 금지

## 반복됐던 버그 (재발 금지)
- 함수 삭제 후 남은 `async` 키워드 → `async is not defined`
- `WORD_CATALOG`는 `window.WORD_CATALOG`로 접근 가능해야 함 (`const`로 선언 금지)
- 스티커/메모 Firebase 경로 불일치 → 읽음 상태 미갱신 (2026-11 수정: 팝업 닫으면 안 읽은 메시지 전부 `DB.markStickersRead`로 처리, 기기에서만 본 메시지는 다음 접속 때 서버에 다시 기록. 최신 1개만 처리하면 재발)
- 결석 배지가 `lastSeen` / `lastActive` 다른 필드를 써서 `daysSince` 오계산
- 시험지 인쇄 레이아웃이 A4 페이지 넘침
- 북마크 해제 어긋남 (2026-11 수정): 북마크 키는 소문자, 해제는 `unbookmarkWord`(전체 북마크 + 모든 폴더 동시 제거). 폴더 화면의 '폴더에서 빼기'만 폴더 단독 제거. 단어 문자열로 북마크를 찾을 땐 항상 소문자 기준 목록(`bookmarks`)을 쓰고 DB 원본 키를 그대로 대입하지 말 것
- CSS 구간을 주석 마커 사이로 통째로 교체하면 사이에 있던 다른 규칙(.list-item, .empty, .ex-box, 리스닝 플레이어 등)이 같이 지워짐 → CSS를 고친 뒤 원본과 선택자 목록을 비교해 사라진 것이 없는지 확인
- 디자인 수정 시 지적받은 곳만 고치고 같은 유형을 놓쳐 사용자가 다시 말하게 함 → 아래 "디자인 수정 규칙" 필수

## 디자인 수정 규칙 (사용자가 같은 말을 두 번 하지 않게)
- 지적 하나를 받으면 **같은 유형 전체**를 찾아 함께 고친다 (예: 아이콘+글 정렬 → 공지·복습·출석·미션·도움말·목록 전부).
- 아이콘+글 한 줄: 아이콘은 **제목(또는 제목+설명 묶음)과 세로 가운데**. 진행 막대·부가 줄은 그 줄 밖으로 분리하고 글 시작선에 맞춰 들여쓴다.
- 보고 전 검사: 가짜 데이터로 모든 카드·배너가 보이게 띄운 뒤 **확대 캡처**로 아이콘↔글 수평, 간격(4px 단위), 글자 최소 11px를 하나씩 확인. 확인 못 한 곳은 "확인 못 함"으로 보고.
- 미리보기 캡처는 실제 글꼴(Pretendard)을 로드한 상태로 찍는다 (`npm pack pretendard` 후 Playwright route로 CDN 요청을 로컬 파일로 연결). 대체 글꼴로 찍으면 줄 높이가 달라 정렬 오류를 놓친다.
- 목록 항목(아이콘+여러 줄)은 아이콘을 **항목 전체**의 세로 가운데에 두고, 진행 막대도 글 칸 안에 넣어 아이콘 아래 빈 공간이 생기지 않게 한다.
- 디자인 기준은 `DESIGN.md`, 아이콘은 `.claude/skills/pro-icons` 스킬.

## 작업 방식
- 필요한 함수·부분만 수정. 파일 전체 재작성 금지
- 작업할 때 필요한 파일만 읽기 (저장소 전체 훑기 금지)
- 작업은 브랜치에서 하고, 사용자가 "배포해줘"라고 할 때만 `main`에 반영
- 배포 전에 `bash tests/run.sh` 통과 확인 (정적 검사 + 에뮬레이터 실동작 검사). 새 기능·버그 수정은 `tests/e2e.js`에 검사 항목을 추가
- 비밀번호·학생 개인정보를 코드에 넣지 말 것 (Firebase에만 보관)
- 답변은 결론 먼저, 짧게, 한국어로
