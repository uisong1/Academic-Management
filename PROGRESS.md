# 진행 상황

새 작업은 이 파일을 먼저 읽고 시작합니다. 끝나면 맨 위 상태와 아래 기록을 갱신합니다.

## 지금 상태

- 배포 기반: 완료. https://academic-management.pages.dev 열림. push 자동 배포만 안 됨(HUMAN_TODO.md 5번)
- 기획(SPEC.md, features.json): 작성됨
- 제품 기능: 첫 버전(로그인, 시험과 과제, 급한 순서, 달력, 공지 붙여넣기, `.ics` 받기) 완성
- 공개 가입: 닫힘. 운영자 이름과 문의 이메일이 필요함

## 다음 작업이 알아야 할 것

- 실제 DB에 `0001`, `0002`를 적용했습니다. 적용 기록은 DB의 `d1_migrations` 표에 있습니다.
- 코드 구조: 화면 `src/app/`, 서버 `functions/_lib/`(SQL은 `db/`에만), 함께 쓰는 계산과 공지 읽기 `shared/`.
- 공개 가입 전에 할 보안 작업은 DECISIONS.md 18번에 있습니다.
- 랜딩 페이지를 올릴 때 첫 화면의 `noindex`를 빼고, `astro.config.mjs`에서 사이트맵을 다시 켜야 합니다.

### 배포하는 법 (자동 배포가 켜지기 전까지)

0. 새 `migrations/` 파일이 있으면 **배포 전에** 실제 D1에 적용하고 `d1_migrations`에 파일 이름을 적습니다. 순서를 바꾸면 로그인과 일정이 500 오류가 납니다.
1. 테스트, 타입 검사, 빌드를 통과시키고 main에 push합니다.
2. 1분쯤 뒤 Cloudflare에서 `academic-management`의 배포 목록을 봅니다. 새 커밋의 배포가 이미 있으면 자동 배포가 켜진 것이니 3번은 하지 않습니다.
3. 없으면 Cloudflare 커넥터의 `execute`로 `POST /accounts/{accountId}/pages/projects/academic-management/deployments`를 부릅니다. 본문은 `FormData`이고 `branch`는 `main`입니다.
4. 배포 상태가 `deploy: success`가 되면 사이트를 브라우저로 검사합니다.

문서만 바뀐 push는 배포하지 않아도 됩니다.

## 기록

### 2026-12-28 배포 기반

- 플레이북 4개를 `docs/playbooks/`에 저장
- Cloudflare Pages 프로젝트 생성, 미리보기 배포 끔
- D1 데이터베이스 생성
- Astro, React, Pages Functions, Vitest 뼈대 작성
- 로컬 확인: 테스트 3개 통과, 타입 오류 0개, 빌드 통과, 로컬 서버에서 `/` 200, `/api/health` 200(DB 연결됨), 없는 주소 404
- 배포본 확인(커밋 `d97528f`): 만든 쪽과 다른 검사 담당이 Playwright로 데스크톱과 휴대폰 크기를 눌러 봄. 첫 화면 200, 가로 넘침 없음, 콘솔 오류 0개, 404 화면과 돌아가기 링크 정상, `/api/health`는 `{"ok":true,"db":true,"signupOpen":false}`
- 남은 작은 일: `/robots.txt`에 사이트맵 주소가 없음, `/api/health`는 HEAD 요청에 404로 답하므로 상태 점검은 GET으로 해야 함, 실제 아이폰 사파리에서는 확인하지 않음

### 2026-12-28 기획과 계획

- 사용자가 제품을 "시험일정이랑 과제일정 확인해주는앱"으로 정함
- `SPEC.md` 작성: 고객, 문제, 경쟁 서비스, 핵심 기능 3개, 안 만들 것, 가격, 결제, 위험
- `features.json` 작성: 40개 항목, 모두 `passes: false`
- 다음 개발 순서: 로그인(AUTH)과 데이터 격리(ISO-01) → 직접 입력(ITEM) → 한 화면(VIEW) → 붙여넣기(PASTE)
- 아직 모르는 것: 숭실대 LMS 캘린더 피드 여부, 2027학년도 1학기 공식 일정, Polar의 한국 개인 계정 가능 여부
