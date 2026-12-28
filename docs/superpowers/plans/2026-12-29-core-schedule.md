# 시험·과제 일정 핵심 기능 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 로그인한 학생이 시험과 과제를 직접 넣거나 공지 글을 붙여 넣고, 급한 순서와 달력으로 보는 웹 앱을 만든다.

**Architecture:** 정적 Astro 페이지 `/app`에 React 화면을 띄운다. 서버는 Pages Functions 하나(`functions/api/[[route]].ts`)가 `handleApi`로 넘기고, SQL은 `functions/_lib/db/`에만 둔다. 화면과 서버가 함께 쓰는 순수 함수는 `shared/`에 둔다.

**Tech Stack:** 기존 의존성만 사용: Astro 7, React 19, Cloudflare Pages Functions, D1, Vitest 5, TypeScript 6. 테스트 DB는 `wrangler`의 `getPlatformProxy({ persist: false })`.

**Spec:** `SPEC.md`, `features.json`, `DECISIONS.md`

## Global Constraints

- 새 npm 의존성 금지. Node 22.23.4 이상. `npm run build`의 출력은 `dist`.
- 회원 정보는 이메일만 받는다. 이름, 학번, 학교 계정, 전화번호를 묻지 않는다.
- 개인 데이터 SQL은 `functions/_lib/db/`에만 두고, 모든 조회·수정·삭제에 세션에서 얻은 `user_id` 조건을 넣는다. 본문이나 주소의 사용자 번호는 쓰지 않는다. 남의 번호는 없는 번호와 똑같이 404다.
- 비밀번호, 세션 토큰, 복구 코드, 초대 코드 원문을 DB나 로그에 남기지 않는다.
- 붙여넣은 원문은 서버로 보내지 않는다.
- 날짜는 `YYYY-MM-DD`, 시각은 `HH:MM` 또는 `null`인 한국 시간 문자열로 저장하고, 기기 시간대로 해석하지 않는다. 시각이 `null`이면 화면에 `시각 미정`.
- `SIGNUP_OPEN`은 `"false"`로 둔다. 정확히 `"true"`일 때만 열린다.
- 오류 응답은 `{ "error": { "code": string, "message": string } }`이고 message는 쉬운 한국어 존댓말이다. 내부 오류 내용은 응답에 넣지 않는다. 모든 API 응답에 `Cache-Control: no-store`.
- 화면 글은 한국어. 너비 360px에서 가로로 넘치지 않고, 모든 입력칸에 이름표가 있고, 키보드만으로 쓸 수 있다.
- 숭실대 LMS에서 된다거나 학교 공식 서비스라는 표현 금지. 가짜 후기와 지어낸 수치 금지. 예시 공지는 직접 짓는다.
- `features.json`의 `passes`는 바꾸지 않는다.

## Review Focus

1. 저장 버튼 두 번 누름, 응답이 끊긴 뒤 재시도 → 같은 가져오기가 두 번 저장되거나 무료 횟수가 두 번 줄지 않는다. (Task 2)
2. 연말에 붙여 넣은 `1/5` → 이듬해로 읽고, 이미 지난 날짜나 애매한 연도는 "확인 필요"다. (Task 3)
3. `2월 30일`, `13/40`, `3/4 정도 진행`, 전화번호, 점수 비율 → 날짜로 조용히 받아들이지 않는다. (Task 3)
4. 세션이 끊긴 채 저장 → 적던 내용이 사라지지 않고 다시 로그인하라고 알린다. (Task 4)
5. 자정 직전과 직후, 기기 시간대가 미국일 때 → 오늘, D-day, 지난 마감이 한국 시간과 맞다. (Task 3, 5)

---

### Task 1: 로그인 서버

**Files:**
- Create: `migrations/0001_accounts.sql`, `functions/api/[[route]].ts`, `functions/_lib/app.ts`(경로 분기, Origin 검사, 오류 처리), `functions/_lib/http.ts`, `functions/_lib/crypto.ts`, `functions/_lib/auth.ts`, `functions/_lib/db/accounts.ts`, `tests/helpers/api.ts`, `tests/auth.test.ts`

**Interfaces:**
- Produces:
  - `handleApi(request: Request, env: Env, now?: number): Promise<Response>` (`now`는 epoch ms)
  - `class ApiError(status: number, code: string, message: string)`, `json(data: unknown, status?: number, headers?: HeadersInit): Response`, `readJson(request): Promise<Record<string, unknown>>` (객체가 아니거나 64KB를 넘으면 400/413)
  - `requireUser(request, env, now): Promise<{ id: string; email: string }>` (없으면 401 `unauthenticated`)
  - 시험 도우미: `createTestApi()` → `{ env, db, call(method, path, { body?, cookie?, origin?, now?, ip? }): Promise<Response>, addInvite(): Promise<string>, signup(email): Promise<{ cookie: string; recoveryCode: string; authKey: string }>, dispose() }`. 모든 migration을 번호순으로 적용한다.

**정한 것:**
- 표: `users(id, email UNIQUE, pw_salt, pw_hash, recovery_hash, is_test, created_at)`, `sessions(token_hash PK, user_id, created_at, expires_at)`, `auth_attempts(key PK, count, window_start)`, `signup_invites(code_hash PK, expires_at, used_at)`. 외래 키는 `ON DELETE CASCADE`. 시각은 epoch ms 정수.
- 이메일은 trim 후 소문자, 최대 254자, `x@y.z` 모양만.
- 무거운 계산은 브라우저가 한다(DECISIONS 4). 서버가 받는 `authKey`는 64자리 소문자 16진수이고, 서버는 `SHA-256(salt(16바이트 무작위) || authKey)`를 저장하고 고정 시간으로 비교한다. 이 형식이 아니면 400.
- 복구 코드는 20바이트 무작위를 Crockford base32로 바꿔 4자씩 `-`로 묶는다. 대소문자, 공백, `-`를 무시하고 비교한다. 해시만 저장한다.
- 세션 토큰은 32바이트 무작위, 30일. 쿠키 `__Host-session=...; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`.
- `POST/PATCH/DELETE`는 `Origin`이 요청 주소의 origin과 같아야 한다(없거나 다르면 403 `bad_origin`).
- 실패 제한: 15분에 이메일당 10회, IP(`CF-Connecting-IP`)당 30회. 키는 `SHA-256(종류 + 값)`. 확인 전에 원자적으로 1을 더하고 한도를 넘으면 429 `too_many_attempts`. 성공하면 이메일 키를 지운다. 지난 창의 행은 지운다. 로그인, 복구, 탈퇴 비밀번호 확인, 초대 코드 확인에 모두 적용한다.
- 가입 잠금: `SIGNUP_OPEN`이 `"true"`가 아니면 (유효하고 안 쓴 초대 코드) **그리고** (`@example.com` 이메일)일 때만 `is_test=1`로 만든다. 그 밖은 403 `signup_closed`. 초대 코드는 관리자가 DB에 해시로 직접 넣고, 만료가 있고 한 번만 쓰인다. 코드 사용과 사용자 생성은 한 transaction이다. `/api/health`의 `signupOpen`은 그대로 둔다.

**주소:**

| 요청 | 본문 | 성공 |
| --- | --- | --- |
| `POST /api/auth/signup` | `{email, authKey, inviteCode?}` | 201 `{user:{email}, recoveryCode}` + 쿠키 |
| `POST /api/auth/login` | `{email, authKey}` | 200 `{user:{email}}` + 쿠키 |
| `POST /api/auth/logout` | 없음 | 204, 세션 행 삭제, 쿠키 만료 |
| `POST /api/auth/reset` | `{email, recoveryCode, authKey}` | 200 `{user, recoveryCode}`(새 코드) + 새 쿠키, 이전 세션 전부 삭제 |
| `GET /api/me` | | 200 `{user:{email}}` |

틀린 비밀번호와 없는 이메일은 같은 401 `bad_credentials`, 틀린 복구 코드와 없는 이메일은 같은 401 `bad_recovery`. 이미 있는 이메일로 가입하면 409 `email_taken`.

- [ ] **Step 1:** `tests/auth.test.ts`에 실패하는 테스트를 쓴다. 이름과 확인할 것:
  - 가입이 닫혀 있으면 초대 코드 없이 403이고 users 0행; 초대 코드가 있어도 `a@naver.com`은 403; 만료되거나 쓴 코드는 403; 같은 코드로 동시에 두 번 가입하면 하나만 성공
  - `SIGNUP_OPEN="true"`면 초대 코드 없이 가입되고 `is_test=0`
  - 가입 → 로그아웃 → 이전 쿠키로 `/api/me` 401 → 로그인 → 200
  - 틀린 authKey와 없는 이메일의 응답 상태와 본문이 같다
  - 쿠키에 `HttpOnly`, `Secure`, `SameSite=Lax`가 있다
  - 모든 표를 덤프한 문자열에 authKey, 세션 토큰, 복구 코드, 초대 코드 원문이 없다
  - 복구 코드로 바꾸면 이전 세션과 이전 authKey가 막히고, 쓴 코드는 401, 새 코드는 된다
  - 11번째 실패는 맞는 authKey여도 429, 15분 뒤에는 200; IP 31번째 실패는 429
  - 30일 지난 세션은 401
  - Origin이 없거나 다르면 403; 깨진 JSON은 400; 없는 주소는 404; DB 오류는 500이고 내부 메시지가 없다
- [ ] **Step 2:** `npx vitest run tests/auth.test.ts` → FAIL
- [ ] **Step 3:** 위 파일들을 구현한다
- [ ] **Step 4:** `npm test && npm run typecheck && npm run build` → 모두 통과
- [ ] **Step 5:** `git commit -m "feat: 이메일 로그인과 가입 잠금 서버 추가"`

### Task 2: 일정 서버와 계정 격리

**Files:**
- Create: `migrations/0002_schedule.sql`, `shared/types.ts`, `shared/validate.ts`, `shared/ics.ts`, `functions/_lib/db/schedule.ts`, `functions/_lib/schedule.ts`, `tests/schedule.test.ts`, `tests/isolation.test.ts`, `tests/ics.test.ts`
- Modify: `functions/_lib/app.ts`, `functions/_lib/auth.ts`(탈퇴), `functions/tsconfig.json`과 `tsconfig.json`(`shared/` 포함)

**Interfaces:**
- Consumes: Task 1의 `ApiError`, `json`, `readJson`, `requireUser`, `createTestApi`
- Produces (`shared/types.ts`):
  ```ts
  export type Kind = 'exam' | 'assignment';
  export interface ItemInput { kind: Kind; title: string; courseName: string; dueDate: string; dueTime: string | null; place: string; scope: string; submitMethod: string }
  export interface Item extends ItemInput { id: string; courseId: string; done: boolean }
  export interface Course { id: string; name: string; itemCount: number }
  export const FREE_IMPORTS = 5;
  export interface Me { user: { email: string }; imports: { used: number; limit: number } }
  ```
  - `shared/validate.ts`: `validateItem(value: unknown): { ok: true; item: ItemInput } | { ok: false; message: string }`, `isRealDate(s: string): boolean`
  - `shared/ics.ts`: `toIcs(items: Item[], now: number): string`

**정한 것:**
- 길이(trim 후): title 1–100, courseName 1–60, place 100, scope 500, submitMethod 200. 날짜는 실제 있는 날, 연도 2020–2100. 시각은 `00:00`–`23:59`.
- 표: `courses(id, user_id, name, created_at, UNIQUE(user_id,name), UNIQUE(id,user_id))`, `items(...; FOREIGN KEY(course_id,user_id) REFERENCES courses(id,user_id))`, `imports(user_id, id, item_count, created_at, PRIMARY KEY(user_id,id))`. `items(user_id, due_date)` 색인.
- 일정은 `courseName`을 받고 서버가 그 사용자의 과목을 찾거나 만든다.
- 완료는 과제만 된다. 시험에 `done:true`는 400. 종류를 시험으로 바꾸면 완료가 풀린다.
- 과목에 일정이 있으면 삭제는 409 `course_in_use`. 이름이 겹치면 409 `course_exists`.
- 사용자당 일정 1000개, 과목 200개까지. 넘으면 409 `limit_reached`.
- 가져오기는 `id`(UUID, 브라우저가 만듦)로 한 번만 저장된다. 이미 있는 `id`면 아무것도 바꾸지 않고 200 `{saved: 이전 개수, imports}`. 한도 검사, 횟수 기록, 일정 저장은 한 `db.batch`에서 원자적으로 한다. 한도를 넘으면 403 `import_limit`이고 아무것도 저장되지 않는다. 항목은 1–50개이고 하나라도 틀리면 전부 저장하지 않는다. 직접 입력은 한도와 무관하다.
- `.ics`: CRLF, 75바이트 줄 접기(한글이 깨지지 않게), 글자 이스케이프, `UID:<id>@academic-management`. 시각이 있으면 UTC(`Z`)로 바꿔 쓴다. 시험은 1시간, 과제는 마감 시각에 끝나는 30분. 시각이 없으면 `VALUE=DATE` 하루 종일. 제목은 `[시험] 과목 제목` 또는 `[과제] 과목 제목`. 장소는 `LOCATION`, 범위와 제출 방법은 `DESCRIPTION`. 완료한 과제는 뺀다.

**주소:** 모두 로그인 필요.

| 요청 | 성공 |
| --- | --- |
| `GET /api/me` | 200 `Me` |
| `GET /api/items` | 200 `{items: Item[]}` 날짜, 시각 순(미정은 그날 끝) |
| `POST /api/items` (`ItemInput`) | 201 `{item}` |
| `GET /api/items/:id` | 200 `{item}` |
| `PATCH /api/items/:id` (`Partial<ItemInput> & {done?}`) | 200 `{item}` |
| `DELETE /api/items/:id` | 204 |
| `GET /api/courses` | 200 `{courses}` |
| `PATCH /api/courses/:id` `{name}` | 200 `{course}` |
| `DELETE /api/courses/:id` | 204 |
| `POST /api/imports` `{id, items: ItemInput[]}` | 201 `{saved, imports}` |
| `GET /api/calendar.ics` | 200 `text/calendar; charset=utf-8`, `Content-Disposition: attachment; filename="schedule.ics"` |
| `POST /api/account/delete` `{authKey}` | 204, 사용자와 딸린 행 전부 삭제, 쿠키 만료. 틀리면 401 `bad_credentials` |

- [ ] **Step 1:** 실패하는 테스트를 쓴다.
  - `isolation.test.ts`: A와 B를 만들고 A가 과목과 일정을 넣은 뒤, B가 A의 일정 번호로 GET/PATCH/DELETE, 과목 번호로 PATCH/DELETE → 전부 404이고 A의 표 덤프가 전후로 같다. B의 목록, 과목, `.ics`에 A 데이터가 없다. B가 본문에 `userId`, `user_id`, `courseId`로 A의 값을 넣어도 B의 데이터로만 저장된다. A와 B가 같은 가져오기 `id`를 써도 각자 저장된다. 로그인 없이 위 표의 모든 주소 → 401
  - `schedule.test.ts`: 추가/수정/삭제, 시각 null 유지, 완료와 되돌리기, 시험 완료 400, 없는 날짜(`2027-02-30`) 400, 긴 제목 400, 과목 규칙, 가져오기 5번 뒤 6번째 403이고 일정 수 그대로, 그 뒤 직접 입력 201, 같은 `id` 재전송은 횟수와 일정이 늘지 않음, 남은 1번에서 서로 다른 `id` 동시 2건은 하나만 저장, 하나가 틀린 묶음은 0건 저장, 탈퇴 뒤 모든 표에서 그 사용자 0행이고 로그인 401이며 다른 사용자 데이터는 그대로
  - `ics.test.ts`: `2027-04-20 15:00` 시험 → `DTSTART:20270420T060000Z`; `2027-04-20 08:00` → 전날 UTC; 시각 없음 → `DTSTART;VALUE=DATE:20270420`과 `DTEND;VALUE=DATE:20270421`; 쉼표·세미콜론·줄바꿈 이스케이프; 모든 줄이 75바이트 이하이고 접은 것을 펴면 원래 한글과 같다
- [ ] **Step 2:** `npx vitest run tests/schedule.test.ts tests/isolation.test.ts tests/ics.test.ts` → FAIL
- [ ] **Step 3:** 구현한다
- [ ] **Step 4:** `npm test && npm run typecheck && npm run build` → 모두 통과
- [ ] **Step 5:** `git commit -m "feat: 시험과 과제 저장, 계정 격리, 가져오기 한도 추가"`

### Task 3: 한국 시간 계산과 공지 읽기

**Files:**
- Create: `shared/kst.ts`, `shared/parse.ts`, `tests/kst.test.ts`, `tests/parse.test.ts`, `tests/fixtures/notices.ts`

이 작업은 다른 작업의 파일을 고치지 않는다. `Kind`는 `shared/parse.ts`에서 `'exam' | 'assignment'`로 직접 적는다.

**Interfaces:**
- Produces:
  - `kstNow(ms: number): { date: string; time: string }`, `addDays(date: string, n: number): string`, `daysBetween(from: string, to: string): number`, `weekday(date: string): number`(0=일), `weekStart(date: string): string`(월요일), `formatDate(date: string): string`(`4/20(월)`)
  - ```ts
    export interface Candidate { kind: 'exam' | 'assignment'; title: string; date: string | null; time: string | null; place: string; scope: string; submitMethod: string; checks: string[] }
    export function parseNotice(text: string, today: string): Candidate[]
    ```
  - `checks`가 비어 있지 않으면 "확인 필요"다. 각 원소는 사용자에게 보여 줄 한국어 이유다.

**정한 것:**
- 읽을 형태: `10월 20일(화) 오후 3시`, `10/20 15:00`, `2026.10.20`, `2026-10-20`, `다음 주 수요일`, `이번 주 금요일`, `10/20~10/24`, `자정까지`, `오후 3시 30분`, `오후 3시 반`, `18시`, `23:59`.
- 연도가 없으면 오늘 이후 가장 가까운 날로 읽는다. 올해 날짜가 이미 지나 이듬해가 됐고 오늘부터 60일보다 멀면, 또는 결과가 오늘부터 180일보다 멀면 확인 필요. 연도가 적힌 날짜가 과거면 확인 필요.
- 요일이 날짜와 다르면 확인 필요. 없는 날짜(`2월 30일`)는 `date: null`이고 확인 필요.
- `이번 주`, `다음 주`, `내일`은 오늘 기준(월요일 시작)으로 날짜를 채우되, 공지를 쓴 날이 다를 수 있으므로 항상 확인 필요.
- 기간: 과제는 끝나는 날을 마감으로 하고, 시험은 시작하는 날을 채우고 확인 필요.
- `자정`, `24:00`, `00:00까지`, `밤 12시`는 `time: null`이고 항상 확인 필요.
- 오전/오후가 없는 `3시`, `3:00`처럼 1–7시는 확인 필요. `15:00`, `09:00`, `9시`–`12시`는 그대로 읽는다. 시험 시간이 `15:00~16:15`면 시작 시각. `50분간`, `3학점`, `2~5장`은 시각이나 날짜가 아니다.
- 종류: `시험, 중간고사, 기말고사, 퀴즈, 고사` → exam. `과제, 제출, 레포트, 리포트, 보고서, 마감, 숙제` → assignment. 둘 다 있거나 둘 다 없으면 가장 가까운 단서로 고르고 확인 필요.
- 한 글에 일정이 여러 개면 각각 후보가 된다. 날짜가 다음 줄에 있거나 `일시: / 장소: / 범위:` 형태로 나뉜 공지는 하나로 합친다. 공지 작성일, 성적 발표일처럼 시험도 마감도 아닌 날짜는 후보로 만들지 않거나 확인 필요로 둔다. `시험이 10/20에서 10/27로 변경`은 뒤 날짜를 채우고 확인 필요.
- 날짜가 전혀 없으면 `[]`. 시험/과제 단서와 날짜 모두 불확실할 때는 조용히 확정하지 말고 확인 필요로 둔다.
- 1만 자 글을 200ms 안에 읽고, 제곱 시간이 걸리는 정규식을 쓰지 않는다.

- [ ] **Step 1:** `tests/fixtures/notices.ts`에 직접 지은 예시 45개 이상을 `{ name, today, text, expected: {kind, date, time, needsCheck, place?, scope?}[] }`로 적는다. **예상값은 구현 전에 사람 판단으로 정하고, 구현에 맞춰 바꾸지 않는다.** 위 규칙과 Review Focus 2, 3을 모두 덮고, 일부러 어렵고 자연스러운 공지를 15개 이상 넣는다.
- [ ] **Step 2:** `parse.test.ts`에서 확인: 예시 수 ≥ 45; 종류와 날짜를 맞힌 예시 비율 ≥ 90%(비율을 출력); `checks`가 빈 후보 중 날짜, 시각, 종류가 예상과 다르거나 예상에 없는 것 0개; 1만 자 글 200ms 미만. `kst.test.ts`에서 확인: `2027-04-12T14:59:59Z` → `2027-04-12 23:59`, 1초 뒤 → `2027-04-13 00:00`; `process.env.TZ`가 `America/Los_Angeles`여도 같다; 연말과 윤년(`2028-02-28`+1=`2028-02-29`)
- [ ] **Step 3:** `npx vitest run tests/kst.test.ts tests/parse.test.ts` → FAIL
- [ ] **Step 4:** 구현한다. 90%를 넘기려고 예시를 빼거나 쉽게 바꾸지 않는다.
- [ ] **Step 5:** `npm test && npm run typecheck` → 통과
- [ ] **Step 6:** `git commit -m "feat: 공지 글에서 시험과 과제 날짜 찾기 추가"`

### Task 4: 로그인 화면과 일정 화면

**Files:**
- Create: `src/pages/app.astro`(noindex, `client:only="react"`), `src/app/App.tsx`, `src/app/api.ts`, `src/app/authKey.ts`, `src/app/AuthScreen.tsx`, `src/app/RecoveryCode.tsx`, `src/app/Home.tsx`, `src/app/Agenda.tsx`, `src/app/ItemForm.tsx`, `src/app/Settings.tsx`, `src/app/app.css`, `shared/agenda.ts`, `tests/agenda.test.ts`, `tests/authKey.test.ts`
- Modify: `astro.config.mjs`(사이트맵에서 `/app` 제외)

**Interfaces:**
- Consumes: Task 2의 타입과 주소, Task 3의 `shared/kst.ts`
- Produces:
  - `deriveAuthKey(email: string, password: string): Promise<string>`: PBKDF2-SHA-256, 600,000회, 32바이트, 소금은 `academic-management:v1:` + 정리한 이메일의 UTF-8. 비밀번호는 NFC로 맞춘다. 소문자 16진수.
  - `api<T>(method, path, body?): Promise<T>`, `class ApiFailure { status; code; message }`
  - `buildAgenda(items: Item[], now: { date: string; time: string }): { nextExam: Item | null; overdue: Item[]; today: Item[]; thisWeek: Item[]; nextWeek: Item[]; later: Item[]; done: Item[]; pastExams: Item[] }`, `dDay(date, today): string`(`D-7`, `D-DAY`, `D+2`), `examClashes(items, today): { date: string; count: number }[]`
  - `<ItemForm initial courses onSave onClose />`, `Home`은 `items`, `courses`, `me`, `reload()`를 가진다

**정한 것:**
- `지난 마감`: 끝내지 않은 과제 중 마감이 지난 것. 시각이 없으면 다음 날부터 지난 것이다. 시험은 지나면 `pastExams`(접힌 "지난 시험"). 완료한 과제는 접힌 "완료한 과제"에 두고 되돌릴 수 있다. 정렬은 날짜, 시각 순이고 미정은 그날 끝이다. 주는 월요일에 시작한다.
- 첫 화면 구성은 SPEC 5-2의 그림을 따른다: 오늘 날짜와 `+ 추가`, 다음 시험 카드(D-day, 시각, 장소, 범위), 지난 마감, 오늘, 이번 주, 다음 주, 나중. 분이 바뀌거나 화면으로 돌아오면 현재 시각을 다시 읽는다.
- 비밀번호는 10자 이상. 가입과 복구 뒤 복구 코드를 한 번 보여 주고 "복사"와 "적어 두었어요" 확인을 거쳐야 넘어간다. 잃어버리면 찾을 수 없다고 적는다. 가입 화면에는 가입이 닫혀 있으면(`/api/health`의 `signupOpen`) "아직 가입을 받지 않아요. 초대 코드가 있으면 넣어 주세요"와 초대 코드 칸을 보여 준다.
- 저장 중에는 버튼을 막는다. 저장이 실패하면 창과 입력을 그대로 두고 이유를 보여 준다. 401이면 입력을 유지한 채 다시 로그인하는 창을 띄우고, 로그인하면 이어서 저장할 수 있다.
- 삭제는 화면 안에서 한 번 더 확인한다(`window.confirm` 금지). 완료는 바로 반영하고 실패하면 되돌린다.
- 창은 `<dialog>`의 `showModal()`을 쓴다. Esc로 닫히고 닫으면 원래 버튼으로 초점이 돌아간다.
- 설정: 이메일, 과목 이름 바꾸기와 삭제, `.ics` 받기, 로그아웃, 탈퇴(비밀번호와 확인). 알림이나 학기권처럼 아직 없는 기능은 쓰지 않는다.
- 모양: 종이 느낌의 밝은 바탕(`Base.astro`의 색 변수), 시험은 따뜻한 붉은 계열, 과제는 초록 계열이되 색만으로 구분하지 않고 글자 표를 함께 쓴다. 다음 시험 카드의 D-day가 화면에서 가장 큰 글자다. 그라데이션, 유리 효과, 장식용 이모지 금지. 누르는 곳은 44px 이상, 본문 16px 이상, 글자 대비 4.5:1 이상.

- [ ] **Step 1:** 실패하는 테스트를 쓴다: `buildAgenda`를 `now={date:'2027-04-13',time:'23:58'}`에서 — 오늘 23:59 과제는 오늘, 23:57 과제는 지난 마감, 시각 없는 오늘 과제는 오늘, 어제 시각 없는 과제는 지난 마감, 오늘 09:00 시험은 pastExams, 완료한 지난 과제는 done; 일요일에 다음 날(월)은 nextWeek; `examClashes`는 같은 날 시험 2개만 알리고 지난 날은 뺀다. `deriveAuthKey`는 이메일 대소문자와 공백이 달라도 같고, 64자리 16진수이며, Node `crypto.pbkdf2Sync` 결과와 같다.
- [ ] **Step 2:** `npx vitest run tests/agenda.test.ts tests/authKey.test.ts` → FAIL
- [ ] **Step 3:** 구현한다
- [ ] **Step 4:** `npm test && npm run typecheck && npm run build` → 통과. `npx wrangler d1 migrations apply DB --local` 뒤 `npx wrangler pages dev --port 8788`을 띄우고 Playwright로 가입(초대 코드는 로컬 DB에 해시로 넣음), 시험과 과제 추가, 수정, 완료, 삭제, 새로고침을 360px 너비에서 눌러 보고 스크린샷을 직접 본다.
- [ ] **Step 5:** `git commit -m "feat: 로그인 화면과 급한 순서 일정 화면 추가"`

### Task 5: 달력, 거르기, 붙여넣기 화면과 전체 흐름 시험

**Files:**
- Create: `src/app/MonthCalendar.tsx`, `src/app/PasteImport.tsx`, `shared/month.ts`, `tests/month.test.ts`, `e2e/flow.mjs`
- Modify: `src/app/Home.tsx`, `src/app/app.css`, `package.json`(`"e2e": "node e2e/flow.mjs"`), `README.md`

**Interfaces:**
- Consumes: Task 2의 `POST /api/imports`, Task 3의 `parseNotice`, Task 4의 `Home`, `api`, `examClashes`
- Produces: `monthGrid(month: string): string[][]`(`YYYY-MM`, 월요일 시작, 7칸씩 주 단위 날짜), `BASE_URL=<주소> INVITE_CODES=<쉼표로 나눈 코드 2개> npm run e2e`

**정한 것:**
- 거르기 `전체/시험/과제`와 보기 `목록/달력`은 버튼이고 `aria-pressed`를 쓴다. 달력에서 날짜를 누르면 그날 일정이 아래에 나온다. 달력 칸은 360px에서 시험과 과제 개수를 글자로 보인다.
- 같은 날 시험이 2개 이상이면 `4/20(화)에 시험이 2개 있어요`처럼 알린다.
- 붙여넣기: 글을 넣고 과목을 적고 "일정 찾기" → 후보마다 종류, 제목, 과목, 날짜, 시각, 장소, 범위, 제출 방법을 고치는 줄 → 저장. 글이 브라우저를 떠나지 않는다고 적는다. 화면에 남은 무료 횟수를 보여 준다.
- 확인 필요 줄에는 이유를 보여 준다. 사용자가 날짜나 시각을 고치거나 "이대로 맞아요"를 누르기 전에는 그 줄을 저장할 수 없다. 날짜가 비면 저장할 수 없다. 줄은 빼고 저장할 수 있다. 확인 안 한 줄이 남아 있으면 확인한 줄만 저장된다는 것을 저장 버튼 옆에 개수로 밝힌다.
- 못 찾으면 "직접 입력하기" 버튼으로 이어진다. 한도에 걸리면 직접 입력은 계속 무료로 된다고 알리고, 결제가 아직 없으므로 학기권은 "준비 중"이라고 쓴다.
- 가져오기 `id`는 확인 화면이 열릴 때 한 번 만들고, 실패 후 재시도에도 같은 값을 쓴다.
- `e2e/flow.mjs`는 `BASE_URL`에서 Playwright로 검사하고, 단계마다 통과/실패 한 줄과 스크린샷(`e2e/output/`, git에서 제외)을 남기고 실패하면 0이 아닌 값으로 끝난다. 서버는 띄우지 않는다. 끝나면 만든 계정을 탈퇴시킨다.

- [ ] **Step 1:** 실패하는 `tests/month.test.ts`: `2027-02`의 첫 칸은 `2027-02-01`이고 4주; `2027-05` 첫 칸은 `2027-04-26`; 모든 줄 7칸.
- [ ] **Step 2:** `npx vitest run tests/month.test.ts` → FAIL
- [ ] **Step 3:** 화면을 구현하고 `e2e/flow.mjs`를 쓴다. 검사할 것: 계정 A 가입과 복구 코드, 직접 추가, 붙여넣기로 2건 찾기, 저장 전 `GET /api/items` 개수 그대로, 확인 필요 줄 저장 막힘, 저장 뒤 목록에 보임, 붙여넣기부터 저장까지 모든 요청 본문에 원문의 표식 문자열이 없음, 거르기와 달력, 새로고침 뒤 유지, 다른 브라우저 context 로그인 뒤 같음, 시간대 `America/Los_Angeles` context에서 D-day 같음, 360px에서 `scrollWidth <= innerWidth`, 키보드만으로 일정 추가, 계정 B에서 A의 번호로 GET/PATCH/DELETE 404와 A 데이터 그대로, 6번째 가져오기 403과 안내, 로그아웃과 틀린 비밀번호, 복구 코드로 비밀번호 바꾸기, 탈퇴 뒤 로그인 실패.
- [ ] **Step 4:** `npm test && npm run typecheck && npm run build` → 통과. 로컬 `wrangler pages dev`에서 `npm run e2e` → 모든 단계 통과. 스크린샷을 직접 본다.
- [ ] **Step 5:** `git commit -m "feat: 공지 붙여넣기, 달력, 전체 흐름 시험 추가"`
