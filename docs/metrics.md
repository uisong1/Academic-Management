# 방문과 가입 수 보는 법

숫자는 D1 `academic-management-db`의 `daily_counts`에 한국 날짜별로 쌓입니다. 이 표에는 개인정보가 없습니다. 접속 위치마다 15분 100번, 이름(visit, view, demo)마다 하루 10,000번을 넘으면 세지 않습니다. 학교처럼 한 주소를 여럿이 쓰면 실제보다 적게 나올 수 있습니다. 이 제한을 위해 접속 주소의 해시와 횟수를 `auth_attempts`에 잠깐 둡니다(DECISIONS.md 28번).

| name | 뜻 |
| --- | --- |
| `visit` | 방문. 브라우저 탭 하나에 한 번. `source`는 들어온 곳 |
| `view` | 화면을 연 횟수 |
| `demo` | 첫 화면의 공지 칸을 고친 횟수. 화면을 한 번 열 때 최대 한 번 |
| `signup`, `first_item`, `items_3`, `imports_5` | 가입, 첫 일정, 일정 3개, 무료 가져오기 5번을 다 씀. 계정마다 한 번 |
| `pay`, `refund` | 결제와 환불. 지금은 시험 결제만 있어 `is_test = 1`로만 쌓임 |

`is_test`가 1이면 시험입니다. 자동 검사 브라우저, `?test=1`로 연 브라우저, 초대 코드로 만든 계정이 여기에 들어갑니다. **보고에는 `is_test = 0`만 씁니다.**

## 날짜별 표

Cloudflare 커넥터의 `execute`로 아래 SQL을 `POST /accounts/{accountId}/d1/database/7196c492-c5d9-4438-9de1-ed36be7e567b/query`에 보냅니다.

```sql
SELECT day,
  SUM(CASE WHEN name = 'visit' THEN count ELSE 0 END) AS visits,
  SUM(CASE WHEN name = 'view' THEN count ELSE 0 END) AS views,
  SUM(CASE WHEN name = 'demo' THEN count ELSE 0 END) AS demos,
  SUM(CASE WHEN name = 'signup' THEN count ELSE 0 END) AS signups,
  SUM(CASE WHEN name = 'first_item' THEN count ELSE 0 END) AS first_items,
  SUM(CASE WHEN name = 'items_3' THEN count ELSE 0 END) AS items_3,
  SUM(CASE WHEN name = 'imports_5' THEN count ELSE 0 END) AS limits,
  SUM(CASE WHEN name = 'pay' THEN count ELSE 0 END) AS pays,
  SUM(CASE WHEN name = 'refund' THEN count ELSE 0 END) AS refunds
FROM daily_counts WHERE is_test = 0 GROUP BY day ORDER BY day DESC LIMIT 30;
```

들어온 곳: `SELECT source, SUM(count) AS visits FROM daily_counts WHERE name = 'visit' AND is_test = 0 GROUP BY source ORDER BY visits DESC;`

많이 본 화면: `SELECT path, SUM(count) AS views FROM daily_counts WHERE name = 'view' AND is_test = 0 GROUP BY path ORDER BY views DESC;`

## 링크를 올릴 때

앱 안에서 연 링크는 어디서 왔는지 비어 있을 때가 많습니다. 주소 뒤에 `?from=everytime`, `?from=instagram`, `?from=kakao`처럼 붙입니다. 쓸 수 있는 이름은 `shared/hit.ts`의 `SOURCES`에 있습니다.
