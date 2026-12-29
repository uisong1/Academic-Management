# 캘린더 파일, 구독, 알림 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `.ics` 파일로 일정을 가져오고, 학기권 사용자는 캘린더 구독 주소를 쓰고, 누구나 마감 전 푸시 알림을 받는다.

**Architecture:** 파일 읽기는 브라우저 안의 순수 함수로 하고 기존 확인 화면과 `/api/imports`를 다시 쓴다. 이용권은 `passes` 표 하나로 판단하고 서버만 검사한다. 예약 알림은 매분 도는 아주 작은 Worker가 Pages의 내부 주소를 부르고, 보낼 대상을 고르고 보내는 일은 모두 Pages Functions가 한다.

**Tech Stack:** 기존 의존성만 사용. 웹 푸시 암호화(RFC 8291, 8292)는 WebCrypto로 직접 만든다.

**Spec:** `SPEC.md` 4, 5-1, 5-3, 8, 9. `features.json`의 ICS-01, PLAN-01~04, PUSH-01, PUSH-02. `DECISIONS.md`

## Global Constraints

- 새 npm 의존성 금지. `npm run build` 출력은 `dist`.
- 개인 데이터 SQL은 `functions/_lib/db/`에만 두고, 모든 문장에 세션에서 얻은 `user_id` 조건을 넣는다. 남의 번호는 없는 번호와 똑같이 404다.
- 비밀 키, 구독 토큰, 푸시 주소, 파일 원문을 로그나 응답에 남기지 않는다. 구독 토큰은 해시만 DB에 둔다.
- 고른 `.ics` 파일은 서버로 보내지 않는다. 서버로는 확인한 일정 항목만 간다.
- 날짜와 시각은 한국 시간 문자열(`YYYY-MM-DD`, `HH:MM` 또는 `null`)이다.
- 이용권과 무료 한도는 서버에서 검사한다. 결제가 아직 없으므로 화면에서는 학기권을 "준비 중"이라고 쓴다.
- 숭실대 LMS에서 된다고 쓰지 않는다. 알림이 제출을 보장하지 않는다고 적는다.
- 오류 응답 형식, 쉬운 한국어, 너비 360px, 이름표, 키보드 사용은 첫 계획(`2026-12-29-core-schedule.md`)의 Global Constraints를 그대로 따른다.
- `features.json`과 저장소 맨 위의 `*.md`는 고치지 않는다. 이미 적용한 migration은 고치지 않는다.
- 한 요청의 CPU는 10ms, 바깥 요청은 50번까지다(무료 요금제).

## Review Focus

1. 파일의 과거 일정, 반복 일정, 취소된 일정(`STATUS:CANCELLED`) → 조용히 저장하지 않는다. (Task 1)
2. 사용자가 직접 고친 일정을 같은 파일로 다시 가져옴 → 확인 없이 되돌리지 않는다. (Task 1)
3. 이용권이 끝나거나 환불된 뒤 캘린더 앱이 계속 요청 → 일정을 주지 않고, 주소의 존재도 알리지 않는다. (Task 2)
4. 예약 실행이 겹치거나 한 번 빠짐 → 같은 알림이 두 번 가지 않고, 짧게 빠진 것은 다음 실행이 보낸다. (Task 3)
5. 같은 휴대폰에서 다른 계정으로 로그인 → 앞 사람의 일정 알림이 가지 않는다. (Task 3)

---

### Task 1: `.ics` 파일 가져오기 (ICS-01)

**Files:**
- Create: `migrations/0003_item_source.sql`, `shared/icsParse.ts`, `src/app/icsRows.ts`, `src/app/ChangedRows.tsx`, `tests/icsParse.test.ts`, `tests/icsRows.test.ts`, `tests/fixtures/calendars.ts`
- Modify: `shared/types.ts`, `shared/validate.ts`, `functions/_lib/schedule.ts`, `functions/_lib/db/schedule.ts`, `src/app/PasteImport.tsx`, `src/app/importRows.ts`, `src/app/Home.tsx`, `src/app/app.css`, `tests/schedule.test.ts`, `tests/isolation.test.ts`, `e2e/flow.mjs`

**Interfaces:**
- Produces:
  ```ts
  // shared/icsParse.ts
  export interface CalendarEvent { uid: string; title: string; course: string; kind: 'exam' | 'assignment'; date: string; time: string | null; place: string; checks: string[] }
  export type CalendarFile = { ok: true; events: CalendarEvent[]; skipped: string[] } | { ok: false; message: string }
  export function parseIcs(text: string): CalendarFile
  // shared/types.ts: Item에 sourceKey: string | null, ImportItem = ItemInput & { sourceKey?: string }, ImportUpdate = { itemId: string; dueDate: string; dueTime: string | null }
  // src/app/icsRows.ts
  export function sortEvents(events: (CalendarEvent & { sourceKey: string })[], items: Item[], today: string): { fresh; changed: { item: Item; dueDate: string; dueTime: string | null }[]; same: number; past: number }
  ```
- `POST /api/imports` 본문이 `{ id, items: ImportItem[], updates?: ImportUpdate[] }`가 된다. `updates`가 없으면 지금과 똑같이 동작한다.

**정한 것:**
- `items`에 `source_key TEXT`(null 가능)와 `(user_id, source_key)` 고유 색인을 더한다. `sourceKey`는 브라우저가 계산한 UID의 SHA-256 소문자 16진수 64자다. UID 원문은 서버로 보내지 않는다.
- 읽기: 줄 접기 풀기, `\n \, \; \\` 풀기, CRLF와 LF, BOM. `DTSTART`를 쓰고 없으면 `DUE`, `DTEND` 순. `Z`는 한국 시간으로 바꾼다. `TZID`는 `Intl`로 바꾸고, 모르는 `TZID`나 시간대가 없는 시각은 적힌 그대로 읽고 확인 필요. `VALUE=DATE`는 시각 `null`. 마감이 자정(`00:00`)이면 확인 필요. `RRULE`이 있으면 첫 날짜만 채우고 확인 필요. `STATUS:CANCELLED`와 날짜가 없는 일정은 `skipped`에 제목을 넣는다. `VTODO`도 읽는다.
- LMS 형식: `UID:event-assignment-…`, 제목 끝의 `[과목 이름]`은 `course`로 떼어 낸다(없으면 빈 문자열이고 위쪽 과목 칸을 쓴다).
- 종류: 제목에 `시험, 고사, 퀴즈, exam, quiz, midterm, final`이 있으면 exam, `과제, 제출, 레포트, 리포트, 보고서, assignment, homework`이거나 UID가 `event-assignment`면 assignment, 둘 다이거나 둘 다 아니면 assignment로 두고 확인 필요. `시험 대비 과제`처럼 둘 다면 확인 필요다.
- UID가 없으면 확인 필요로 두지 않고 `sourceKey` 없이 저장한다. 한 파일에 같은 UID가 여러 번이면 `RECURRENCE-ID`가 없는 마지막 것을 쓴다.
- 파일은 2MB, 일정 2000개까지. 달력 파일이 아니거나, 읽을 일정이 없거나, 너무 크면 `ok:false`와 이유(무엇이 문제이고 무엇을 하면 되는지)를 준다. 기존 일정은 건드리지 않는다.
- 화면: 공지 붙여넣기 창 첫 단계에 "캘린더 파일(.ics) 고르기"를 더한다. 파일은 이 브라우저 안에서만 읽는다고 적는다. 고르면 기존 확인 화면이 열린다.
  - 새 일정은 기존 줄 그대로. 오늘 이전 일정은 빼고 "지난 일정 N개는 뺐어요"라고 알린다. 이미 있고 바뀌지 않은 것은 "이미 있는 일정 N개"로만 알린다.
  - 바뀐 일정은 위쪽에 `전 → 후` 날짜와 시각으로 보이고 하나씩 "바꾸기"를 골라야 저장된다. 처음에는 고르지 않은 상태다.
  - 한 번에 50개까지다. 새 일정이 50개를 넘으면 가까운 50개만 보여 주고 나머지 개수를 알린다.
  - 새 일정도 바뀐 일정도 없으면 저장 버튼 대신 "새로 바뀐 일정이 없어요"를 보이고 횟수를 쓰지 않는다.
- 서버: `items`와 `updates`를 합쳐 1–50개. 한 `db.batch`에서 한도, 횟수, 새 일정, 바뀐 일정을 함께 처리한다. `updates`의 `itemId`가 하나라도 내 것이 아니면 404이고 아무것도 저장하지 않으며 횟수도 줄지 않는다. 이미 있는 `sourceKey`는 새로 만들지 않고 건너뛴다. 바꾸는 것은 날짜와 시각뿐이다. 응답 `saved`는 실제로 만들거나 바꾼 수다. 재전송하면 처음과 같은 `saved`를 준다.

- [ ] **Step 1:** 실패하는 테스트를 쓴다.
  - `icsParse.test.ts`: `DTSTART:20270420T145900Z` → `2027-04-20 23:59`; `DTSTART:20270420T150000Z` → `2027-04-21`, `00:00`이고 확인 필요; `TZID=Asia/Seoul:20270420T235900` → 그대로이고 확인 없음; `TZID=America/New_York`(서머타임 전후 하나씩); `VALUE=DATE`; 접힌 한글 줄; 이스케이프; `과제 2 [자료구조]` → 제목 `과제 2`, 과목 `자료구조`; 종류 규칙; RRULE; CANCELLED; 같은 UID 두 번; 빈 글, HTML, 잘린 파일, 2MB 초과는 `ok:false`; 기기 시간대가 `America/Los_Angeles`여도 같음
  - `icsRows.test.ts`: 새것, 바뀐 것, 같은 것, 지난 것 나누기. 완료한 과제도 바뀐 것으로 잡힘. 사용자가 날짜를 고친 일정은 바뀐 것으로 보이되 자동 선택되지 않음
  - `schedule.test.ts`: 같은 `sourceKey` 두 번은 1개; 새 일정과 바뀐 일정을 한 번에 저장하고 횟수 1; 바뀐 일정의 제목과 완료는 그대로; 틀린 `sourceKey` 400; 재전송은 같은 `saved`; 한도 뒤 `updates`만 보내도 403이고 그대로
  - `isolation.test.ts`: B가 `updates`에 A의 일정 번호를 넣으면 404, A와 B의 표와 B의 횟수가 그대로; A와 B가 같은 `sourceKey`를 각자 가짐
- [ ] **Step 2:** 새 테스트를 돌려 FAIL을 확인한다
- [ ] **Step 3:** 구현한다
- [ ] **Step 4:** `npm test`, `npm run typecheck`, `npm run build` 통과. `e2e/flow.mjs`에 파일 가져오기(저장, 다시 올려 "새로 바뀐 일정이 없어요", 마감을 바꾼 파일에서 하나만 보임, 고른 뒤 저장, 잘못된 파일의 이유, 파일 속 표식 문자열이 어떤 요청에도 없음)를 더하고 로컬에서 전체 통과
- [ ] **Step 5:** `git commit -m "feat: 캘린더 파일로 일정 가져오기 추가"`

### Task 2: 이용권과 캘린더 구독 (PLAN-03, PLAN-04의 서버 쪽)

**Files:**
- Create: `migrations/0004_passes_and_feeds.sql`, `functions/_lib/db/passes.ts`, `functions/_lib/feed.ts`, `functions/_lib/db/feeds.ts`, `src/app/CalendarFeed.tsx`, `tests/feed.test.ts`
- Modify: `shared/types.ts`, `shared/ics.ts`, `functions/_lib/app.ts`, `functions/_lib/schedule.ts`, `functions/_lib/db/schedule.ts`, `src/app/Settings.tsx`, `src/app/Home.tsx`, `src/app/PasteImport.tsx`, `src/app/app.css`, `tests/helpers/api.ts`, `tests/schedule.test.ts`, `tests/isolation.test.ts`

**Interfaces:**
- Produces: `activePass(db, userId, now): Promise<{ endsAt: number } | null>`; `PASS_ACTIVE_SQL`(다른 문장 안에서 쓰는 `EXISTS` 조건); `Me`에 `pass: { endsAt: number } | null`, `feed: { createdAt: number } | null`이 더해지고 `imports.limit`은 이용권이 있으면 `null`; 시험 도우미 `grantPass(userId | email, { startsAt?, endsAt?, revokedAt? })`

**정한 것:**
- `passes(id TEXT PRIMARY KEY, user_id, source TEXT CHECK (source IN ('test','polar')), starts_at, ends_at, revoked_at, created_at)`. 지금은 관리자가 시험 계정에만 넣는다. 활성은 `starts_at <= now < ends_at`이고 `revoked_at`이 null이다. 기간 상수 `PASS_DAYS = 180`은 `shared/types.ts`에 둔다.
- 이용권이 있으면 가져오기 한도를 검사하지 않는다. 횟수는 계속 기록하지만, 끝난 뒤 무료 한도는 이용권 기간 밖에 한 가져오기만 센다. 한도 검사는 지금처럼 한 문장 안에서 원자적으로 한다.
- `calendar_feeds(user_id PRIMARY KEY, token_hash UNIQUE, created_at)`. 토큰은 32바이트 무작위 base64url이고 만들 때 한 번만 보여 준다. 다시 보고 싶으면 새로 만든다. 새로 만들면 예전 주소는 바로 막힌다.
- `POST /api/feed` → 201 `{ url }`(이용권이 없으면 403 `pass_required`), `DELETE /api/feed` → 204. `GET /api/feed/<토큰>.ics`는 로그인과 쿠키 없이 열린다. 없는 토큰, 이용권 없음, 만료, 환불, 탈퇴는 모두 똑같은 404다. 응답은 `text/calendar`, `inline`, `no-store`.
- 구독 파일에는 `X-WR-CALNAME:시험과제 달력`, `REFRESH-INTERVAL;VALUE=DURATION:PT6H`, `X-PUBLISHED-TTL:PT6H`를 넣는다. 완료한 과제는 뺀다.
- 화면: 설정의 "캘린더 파일" 아래 "캘린더 구독". 이용권이 없으면 "학기권 기능이에요. 준비 중이에요."만 보인다. 있으면 만들기, 복사, 휴대폰에서 열기(`webcal://`), 새로 만들기(예전 주소가 막힌다는 확인), 끄기. 주소를 아는 사람은 일정을 볼 수 있다고 알리고, 캘린더 앱이 새로 읽는 데 하루쯤 걸릴 수 있다고 적는다.

- [ ] **Step 1:** 실패하는 테스트를 쓴다: 무료, 시작 전, 만료(`ends_at` 1ms 전과 정각), 환불 계정의 만들기 403과 기존 주소 404, 모든 404의 상태와 본문이 같음, 일정을 고치면 구독 내용도 바뀜, 새로 만들면 예전 주소 404, 끄기, 탈퇴 뒤 404와 행 0개, DB 덤프에 토큰 원문이 없음, A의 구독에 B의 일정이 없음, 쿠키가 있어도 토큰 주인의 일정만 나옴, 이용권 중 6번째 이후 가져오기 허용, 이용권이 끝나면 기간 밖 횟수만 셈, 만료 뒤에도 일정 보기와 고치기와 `.ics` 받기가 됨
- [ ] **Step 2:** FAIL을 확인한다
- [ ] **Step 3:** 구현한다
- [ ] **Step 4:** `npm test`, `npm run typecheck`, `npm run build` 통과. 로컬에서 이용권을 넣은 계정으로 만들기부터 끄기까지 360px에서 눌러 보고 스크린샷을 직접 본다
- [ ] **Step 5:** `git commit -m "feat: 학기권 캘린더 구독 주소 추가"`

### Task 3: 마감 전 알림 (PUSH-01, PUSH-02, PLAN-02)

**Files:**
- Create: `migrations/0005_reminders.sql`, `shared/reminders.ts`, `functions/_lib/webpush.ts`, `functions/_lib/reminders.ts`, `functions/_lib/db/reminders.ts`, `public/sw.js`, `public/manifest.webmanifest`, `public/icon-192.png`, `public/icon-512.png`, `src/app/Reminders.tsx`, `src/app/push.ts`, `worker/reminder-cron.js`, `tests/webpush.test.ts`, `tests/reminders.test.ts`
- Modify: `functions/_lib/env.ts`, `functions/_lib/app.ts`, `src/app/Settings.tsx`, `src/app/Home.tsx`, `src/app/App.tsx`, `src/pages/app.astro`, `src/app/app.css`, `shared/types.ts`, `tests/isolation.test.ts`

**Interfaces:**
- Consumes: Task 2의 `activePass`, `PASS_ACTIVE_SQL`
- Produces: `OFFSETS = [10080, 4320, 1440, 180] as const`(분); `sendPush(subscription, payload: string, vapid, fetcher?): Promise<'sent' | 'gone' | 'failed'>`; `sendDueReminders(env, now, fetcher?): Promise<{ sent: number; failed: number }>`
- `Env`에 `VAPID_PUBLIC_KEY?`, `VAPID_PRIVATE_KEY?`(JWK 문자열), `CRON_SECRET?`. 없으면 알림 기능은 "준비 중"으로 보이고 서버는 503 `push_unavailable`.

**정한 것:**
- 표: `push_subscriptions(id, user_id, session_hash, endpoint UNIQUE, p256dh, auth, created_at)`, `reminder_settings(user_id PRIMARY KEY, offsets TEXT)`(JSON 배열), `reminder_log(item_id, offset, due_key, sent_at, PRIMARY KEY(item_id, offset, due_key))`. 일정과 사용자를 지우면 함께 지워진다. `items(due_date)` 색인을 더한다. 30일 지난 기록은 지운다.
- 구독은 만든 로그인 세션에 묶는다. 로그아웃, 복구, 세션 삭제 때 그 구독도 지운다. 같은 endpoint를 다른 계정이 등록하면 새 계정 것이 된다. 사용자당 구독 10개까지.
- endpoint는 `https:`이고 알려진 푸시 서비스 호스트(`fcm.googleapis.com`, `*.push.apple.com`, `*.push.services.mozilla.com`, `*.notify.windows.com`)만 받는다. 서버가 아무 주소로나 요청하게 만들 수 없어야 한다.
- 기준 시각: 마감 시각, `null`이면 그날 `09:00`. 시각이 `null`이면 3시간 전 알림은 보내지 않는다. 보낼 시각이 지난 지 30분 안인 것만 보낸다. 일정을 보낼 시각보다 늦게 만들었거나 고쳤으면 보내지 않는다(`items`에 `updated_at`을 더한다).
- 무료는 1440 하나만, 이용권은 여러 개. 무료 계정이 다른 값이나 여러 개를 저장하면 403 `pass_required`. 이용권이 끝나면 저장된 값과 상관없이 1440만 보낸다(1440을 껐다면 그것도 보내지 않는다).
- 보내기 전에 `reminder_log`에 `INSERT … ON CONFLICT DO NOTHING`으로 먼저 차지한 실행만 보낸다. 바깥 요청 수와 CPU를 지키려고 한 번에 최대 20건, 구독 전송 40번까지이고 나머지는 다음 분에 보낸다. 404와 410을 받으면 구독을 지운다. 구독이 하나도 성공하지 못하고 일시 오류면 차지한 기록을 지워 다음 실행이 다시 보낸다.
- `POST /api/internal/reminders`는 `Authorization: Bearer <CRON_SECRET>`을 고정 시간으로 비교하고, 이 주소만 Origin 검사에서 뺀다. 틀리면 404다. 응답은 개수만 준다.
- `worker/reminder-cron.js`는 `* * * * *`로 돌며 Pages 주소 하나만 부른다. 자동 배포되지 않는다고 주석에 적는다.
- 알림 내용: 제목 `내일 시험: 자료구조 중간고사`, 본문 `4/20(화) 15:00 · 강의실 101`. 누르면 `/app`이 열린다. 서비스 워커는 알림만 다루고 요청을 가로채거나 캐시하지 않는다.
- 화면: 설정의 "알림". 켜기 버튼을 누를 때만 권한을 묻고, 켜면 바로 시험 알림 1건을 보낸다. 아이폰·아이패드에서 홈 화면 앱이 아니면 공유 → 홈 화면에 추가 → 그 아이콘으로 열기 순서를 보여 준다. 거부했거나 지원하지 않으면 `.ics` 받기로 안내한다. "알림이 늦거나 오지 않을 수 있어요. 제출은 직접 확인해 주세요."를 항상 보인다. 무료는 하루 전 하나, 이용권은 네 가지를 고른다.

- [ ] **Step 1:** 실패하는 테스트를 쓴다.
  - `webpush.test.ts`: RFC 8291 부록 A의 예시 값과 암호문이 같음(소금과 서버 키를 넣을 수 있게 함); VAPID JWT의 `aud`, `exp`(24시간 이내), `sub`, ES256 서명 검증; 허용하지 않은 호스트, `http:`, 사용자 정보가 든 주소 거부
  - `reminders.test.ts`: 하루 전 15:00 정각에 1건, 1분 전 0건, 29분 뒤 1건, 31분 뒤 0건; 두 번 실행해도 1건; 동시에 두 번 실행해도 1건; 완료, 삭제한 일정 0건; 마감을 바꾸면 새 마감으로 다시 감; 늦게 만든 일정 0건; 시각 미정은 전날 09:00이고 3시간 전은 0건; 이용권으로 네 번 각각 한 번; 만료하면 하루 전만; 무료의 여러 개 저장 403; 410이면 구독 삭제; 일시 오류면 다음 실행에 다시; 로그아웃 뒤 0건; 같은 기기를 B가 등록하면 A의 알림이 가지 않음; 비밀 값이 틀리거나 없으면 404; 21건이면 20건 뒤 나머지 1건
  - `isolation.test.ts`: B가 A의 알림 설정과 구독을 읽거나 지울 수 없음
- [ ] **Step 2:** FAIL을 확인한다
- [ ] **Step 3:** 구현한다
- [ ] **Step 4:** `npm test`, `npm run typecheck`, `npm run build` 통과. 360px에서 켜기, 거부, 지원 안 함, 아이폰 안내 화면을 눌러 보고 스크린샷을 직접 본다
- [ ] **Step 5:** `git commit -m "feat: 시험과 과제 마감 전 알림 추가"`
