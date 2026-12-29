# 학업관리 웹 서비스

- 배포 주소: https://academic-management.pages.dev
- Cloudflare Pages가 main을 받아 `npm run build`를 실행하고 `dist`를 배포합니다. 지금은 push만으로 시작되지 않으니 `PROGRESS.md`의 배포 순서를 따르세요. 미리보기 배포는 꺼져 있습니다.

작업을 시작하기 전에 `PROGRESS.md`를 읽고, 끝나면 갱신합니다. 결정은 `DECISIONS.md`, 사용자가 할 일은 `HUMAN_TODO.md`에 적습니다.

## 명령

| 명령 | 하는 일 |
| --- | --- |
| `npm ci` | 설치 (Node 22.23.4 이상) |
| `npm run dev` | 화면만 띄우기 (`/api`는 안 됨) |
| `npm run preview` | 빌드한 뒤 `/api`와 로컬 DB까지 띄우기 |
| `npm test` | 테스트 |
| `npm run e2e` | 띄워 둔 주소를 브라우저로 끝까지 눌러 보기 (아래 참고) |
| `npm run typecheck` | 타입 검사 |
| `npm run build` | `dist` 만들기 |

### 전체 흐름 시험

```sh
BASE_URL=http://localhost:8788 INVITE_CODES=코드1,코드2 npm run e2e
```

- 서버는 띄우지 않습니다. 로컬이면 먼저 `npm run preview`를 켜고, 배포본이면 그 주소를 넣습니다.
- 아직 쓰지 않은 초대 코드 2개가 필요하고, 실행할 때마다 씁니다. DB의 `signup_invites`에는 코드의 SHA-256만 넣습니다.
- Playwright는 전역에 설치된 것을 씁니다. 없으면 `npm install -g playwright && npx playwright install chromium`.
- 가입과 로그인 시도 제한(같은 네트워크에서 15분에 30번) 때문에 15분에 5번까지만 돌립니다.
- `@example.com` 계정 2개를 만들고 끝나면 지웁니다. 단계별 사진은 `e2e/output/`에 남고 git에는 올리지 않습니다.

## 폴더

| 폴더 | 내용 |
| --- | --- |
| `src/` | 화면 |
| `functions/` | 서버 코드. `functions/api/health.ts`는 `/api/health`가 됩니다 |
| `migrations/` | D1 테이블 변경 SQL. 번호 순서로 추가하고, 이미 적용한 파일은 고치지 않습니다 |
| `shared/` | 화면과 서버가 함께 쓰는 계산. 공지 읽기는 `shared/parse.ts` |
| `tests/` | 테스트 |
| `e2e/` | 전체 흐름 시험 |
| `docs/playbooks/` | 기획과 마케팅 작업 지침 |

빌드가 `migrations/`를 자동으로 적용하지는 않습니다. 새 SQL은 배포 전에 D1에 따로 적용해야 합니다. 비밀 값은 저장소에 넣지 말고 Cloudflare Pages의 secret으로 넣습니다.
