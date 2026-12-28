# 학업관리 웹 서비스

- 배포 주소: https://academic-management.pages.dev
- main에 push하면 Cloudflare Pages가 `npm run build`를 실행하고 `dist`를 배포합니다. 미리보기 배포는 꺼져 있습니다.

작업을 시작하기 전에 `PROGRESS.md`를 읽고, 끝나면 갱신합니다. 결정은 `DECISIONS.md`, 사용자가 할 일은 `HUMAN_TODO.md`에 적습니다.

## 명령

| 명령 | 하는 일 |
| --- | --- |
| `npm ci` | 설치 (Node 22.23.4 이상) |
| `npm run dev` | 화면만 띄우기 (`/api`는 안 됨) |
| `npm run preview` | 빌드한 뒤 `/api`와 로컬 DB까지 띄우기 |
| `npm test` | 테스트 |
| `npm run typecheck` | 타입 검사 |
| `npm run build` | `dist` 만들기 |

## 폴더

| 폴더 | 내용 |
| --- | --- |
| `src/` | 화면 |
| `functions/` | 서버 코드. `functions/api/health.ts`는 `/api/health`가 됩니다 |
| `migrations/` | D1 테이블 변경 SQL. 번호 순서로 추가하고, 이미 적용한 파일은 고치지 않습니다 |
| `tests/` | 테스트 |
| `docs/playbooks/` | 기획과 마케팅 작업 지침 |

빌드가 `migrations/`를 자동으로 적용하지는 않습니다. 새 SQL은 배포 전에 D1에 따로 적용해야 합니다. 비밀 값은 저장소에 넣지 말고 Cloudflare Pages의 secret으로 넣습니다.
