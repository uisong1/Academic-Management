// 실제 주소를 브라우저로 눌러 보는 전체 흐름 시험. 서버를 띄우거나 DB를 직접 건드리지 않는다.
//   BASE_URL=http://localhost:8788 INVITE_CODES=코드1,코드2 npm run e2e
// Playwright는 프로젝트 의존성이 아니라 전역에 설치된 것을 쓴다.
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deriveAuthKey } from '../src/app/authKey.ts';

const STEP_MS = 10_000;
const TOTAL_MS = 150_000;
const OUT = fileURLToPath(new URL('./output/', import.meta.url));

function stop(message) {
  console.error(message);
  process.exit(2);
}

function loadPlaywright() {
  const places = [import.meta.url];
  try {
    const root = execFileSync('npm', ['root', '-g'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    places.push(path.join(root, 'index.js'));
  } catch {
    // 전역 위치를 몰라도 프로젝트 쪽에서 찾아본다.
  }
  for (const place of places) {
    try {
      return createRequire(place)('playwright');
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error;
    }
  }
  return stop('Playwright가 없어요. `npm install -g playwright && npx playwright install chromium`을 실행한 뒤 다시 해 주세요.');
}

let base;
try {
  base = new URL(process.env.BASE_URL ?? '').origin;
} catch {
  stop('BASE_URL에 시험할 주소를 넣어 주세요. 예: BASE_URL=http://localhost:8788');
}
const invites = (process.env.INVITE_CODES ?? '').split(',').map((code) => code.trim()).filter(Boolean);
if (invites.length < 2) stop('INVITE_CODES에 아직 쓰지 않은 초대 코드 2개를 쉼표로 나눠 넣어 주세요.');

const { chromium } = loadPlaywright();
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// ── 시험에 쓰는 값 ────────────────────────────────────────────────────

const run = randomBytes(5).toString('hex');
const secret = () => randomBytes(12).toString('hex');
const a = { email: `e2e-a-${run}@example.com`, passwords: [secret()], recovery: '' };
const b = { email: `e2e-b-${run}@example.com`, passwords: [secret()], recovery: '' };
const accounts = [a, b];
const secrets = () => [...invites, ...accounts.flatMap(({ passwords, recovery }) => [...passwords, recovery])].filter(Boolean);
const hideSecrets = (text) => secrets().reduce((out, each) => out.replaceAll(each, '***'), text);

/** 한국 날짜로 오늘에서 n일 뒤 */
const day = (n) => new Date(Date.now() + 9 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
const korean = (date) => {
  const [y, m, d] = date.split('-').map(Number);
  return `${y}년 ${m}월 ${d}일(${'일월화수목금토'[new Date(`${date}T00:00:00Z`).getUTCDay()]})`;
};
const MARK = `표식${run}`;
// 보내지 않아야 하는 다른 자리: 뺀 줄과, 일정 줄에서 어느 칸에도 담기지 않는 말.
const MARK2 = `둘째표식${run}`;
const NOTICE = [
  `자료구조 안내 ${MARK}`,
  '',
  `중간고사: ${korean(day(9))} 15:00, 장소 강의실 101, 범위 1~5장. 필기구를 챙기세요 ${MARK2}`,
  '',
  `퀴즈 2: ${korean(day(11))} 3시`,
  '',
  `시험 범위는 ${korean(day(7))}에 알려드리겠습니다. ${MARK2}`,
].join('\n');

// 시험에 쓰려고 지어낸 캘린더 파일. 표식은 UID와 설명에만 두어 요청에 실리면 안 된다.
const stamp = (date) => date.replaceAll('-', '');
const calendar = (events) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    ...events.flatMap(([uid, summary, date, ...more]) => [
      'BEGIN:VEVENT',
      `UID:${uid}-${MARK}`,
      `SUMMARY:${summary}`,
      `DTSTART;TZID=Asia/Seoul:${stamp(date)}T180000`,
      `DESCRIPTION:안내 ${MARK}`,
      ...more,
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
    '',
  ].join('\r\n');
const fileEvents = (deadline) => [
  ['event-assignment-1', '파일 과제 [알고리즘]', deadline],
  ['exam-2', '파일 중간고사 [알고리즘]', day(12)],
  ['old-3', '지난 과제 [알고리즘]', day(-3)],
  ['gone-4', '취소된 퀴즈', day(8), 'STATUS:CANCELLED'],
];

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};
const same = (actual, expected, what) =>
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${what}: ${JSON.stringify(actual)} (기대: ${JSON.stringify(expected)})`);

// ── 브라우저 ──────────────────────────────────────────────────────────

const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(base).hostname);
const proxy = !local && (process.env.HTTPS_PROXY ?? process.env.https_proxy);
const browser = await chromium.launch(proxy ? { proxy: { server: proxy } } : {});

/** 콘텐츠 보안 정책(CSP)이 막은 것. 마지막 단계에서 하나도 없는지 본다. */
const violations = [];

async function open(options = {}) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
    ...options,
  });
  context.setDefaultTimeout(STEP_MS);
  context.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) violations.push(`${message.page()?.url()} ${message.text()}`);
  });
  const page = await context.newPage();
  await page.goto(`${base}/app/`);
  return page;
}
const button = (page, name) => page.getByRole('button', { name, exact: true });
const dialog = (page, name) => page.getByRole('dialog', name ? { name } : undefined);
const closed = (page) => dialog(page).waitFor({ state: 'detached' });

/** 화면 안에서 요청해서 브라우저의 쿠키와 Origin을 그대로 쓴다. */
const call = (page, method, url, body) =>
  page.evaluate(
    async ([method, url, body]) => {
      const response = await fetch(url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: response.status, body: await response.json().catch(() => null) };
    },
    [method, url, body],
  );
const itemsOf = async (page) => (await call(page, 'GET', '/api/items')).body.items;

async function signUp(page, account, invite) {
  await button(page, '가입하기').click();
  await page.getByLabel('초대 코드').fill(invite);
  await page.getByLabel('이메일').fill(account.email);
  await page.getByLabel('비밀번호', { exact: true }).fill(account.passwords.at(-1));
  account.tried = true;
  await button(page, '가입하기').click();
  await page.getByRole('heading', { name: '복구 코드를 적어 두세요' }).waitFor();
  account.recovery = (await page.locator('code.recovery').innerText()).trim();
  assert(account.recovery.length >= 16, '복구 코드가 보이지 않아요');
  await page.getByLabel('적어 두었어요').check();
  await button(page, '일정 보러 가기').click();
  await button(page, '직접 추가').waitFor();
}

async function logIn(page, account, password = account.passwords.at(-1)) {
  await page.getByLabel('이메일').fill(account.email);
  await page.getByLabel('비밀번호', { exact: true }).fill(password);
  await button(page, '로그인').click();
}

/** 시도 제한이나 연결 오류를 틀린 비밀번호로 잘못 보지 않는다. */
const refused = (page) => page.getByText('이메일 또는 비밀번호가 맞지 않아요.').waitFor();

async function logOut(page) {
  await button(page, '설정').click();
  await button(page, '로그아웃').click();
  await page.getByRole('heading', { name: '로그인', exact: true }).waitFor();
}

// ── 단계 ──────────────────────────────────────────────────────────────

const started = Date.now();
const failures = [];
let count = 0;
let current;
let stopped = '';
process.on('SIGINT', () => (stopped = '사용자가 멈췄어요'));
process.on('SIGTERM', () => (stopped = '밖에서 멈췄어요'));

async function step(name, task) {
  const number = String(++count).padStart(2, '0');
  let failure = stopped || (Date.now() - started > TOTAL_MS ? '전체 제한 시간을 넘어서 실행하지 않았어요' : '');
  if (!failure) {
    try {
      await task();
    } catch (error) {
      failure = hideSecrets(String(error?.message ?? error)).split('\n').slice(0, 4).join(' / ');
    }
    // 초대 코드와 복구 코드는 사진에 남기지 않는다.
    await current
      ?.screenshot({
        path: path.join(OUT, `${number}${failure ? '-fail' : ''}.png`),
        mask: [current.locator('code.recovery'), current.locator('[name=inviteCode], [name=recoveryCode]')],
        timeout: 5_000,
      })
      .catch(() => {});
  }
  if (failure) failures.push(name);
  console.log(`${failure ? '실패' : '통과'} ${number} ${name}${failure ? ` - ${failure}` : ''}`);
  return !failure;
}

/** 남은 계정을 지운다. 로그인 시도 제한을 아끼려고 만들지 않았거나 이미 지운 것을 본 계정은 건너뛴다. */
async function removeAccount(account) {
  if (!account.tried) return '만들지 않음';
  if (account.deleted) return '이미 탈퇴함';
  const page = await open();
  try {
    for (const password of [...account.passwords].reverse()) {
      const authKey = await deriveAuthKey(account.email, password);
      const login = await call(page, 'POST', '/api/auth/login', { email: account.email, authKey });
      if (login.status === 401) continue;
      assert(login.status !== 429, '로그인 시도 제한에 걸렸어요. 15분 뒤에 직접 지워 주세요');
      assert(login.status < 300, `로그인 응답 ${login.status}`);
      const removed = await call(page, 'POST', '/api/account/delete', { authKey });
      assert(removed.status < 300, `탈퇴 응답 ${removed.status}`);
      return '탈퇴시킴';
    }
    return '가입되지 않았음';
  } finally {
    await page.context().close();
  }
}

async function fileSteps(page) {
  const sent = [];
  const record = (request) => sent.push(`${decodeURIComponent(request.url())} ${request.postData() ?? ''}`);
  page.context().on('request', record);
  const review = dialog(page, '읽은 일정 확인');
  const left = dialog(page, '남은 줄 확인');
  const choose = async (text) => {
    await button(page, '공지 붙여넣기').click();
    await page
      .getByLabel('캘린더 파일(.ics) 고르기')
      .setInputFiles({ name: 'calendar.ics', mimeType: 'text/calendar', buffer: Buffer.from(text) });
  };
  const used = async () => (await call(page, 'GET', '/api/me')).body.imports.used;
  const dates = async () => (await itemsOf(page)).map(({ title, dueDate }) => [title, dueDate]);

  await step('캘린더 파일의 새 일정 저장, 지난 것과 취소된 것은 뺌', async () => {
    await choose(calendar(fileEvents(day(6))));
    await review.getByText('파일에서 새 일정 2개를 읽었어요.').waitFor();
    await review.getByText('지난 일정 1개는 뺐어요.').click();
    await review.getByText('지난 과제').waitFor();
    await review.getByText('취소됐거나 날짜가 없어 뺀 일정 1개').waitFor();
    await button(review, '2개 저장').click();
    await closed(page);
    await page.getByText('2개를 저장했어요.').waitFor();
    same(await dates(), [['파일 과제', day(6)], ['파일 중간고사', day(12)]], '저장한 일정');
    same((await itemsOf(page))[0].courseName, '알고리즘', '과목');
  });

  await step('같은 파일을 다시 고르면 새로 바뀐 일정이 없고 횟수를 쓰지 않음', async () => {
    await choose(calendar(fileEvents(day(6))));
    await review.getByText('새로 바뀐 일정이 없어요.').waitFor();
    await review.getByText('이미 있는 일정 2개').waitFor();
    same(await review.getByRole('button', { name: /저장/ }).count(), 0, '저장 버튼');
    await review.locator('.modal-foot').getByRole('button', { name: '닫기' }).click();
    await closed(page);
    same(await used(), 1, '쓴 횟수');
  });

  await step('마감이 바뀐 파일은 하나만 보이고, 고른 뒤에 바뀜', async () => {
    await choose(calendar(fileEvents(day(7))));
    await review.getByRole('heading', { name: '바뀐 일정 1개' }).waitFor();
    same(await review.locator('.changed li').count(), 1, '바뀐 줄');
    const pick = review.getByRole('checkbox', { name: '파일 과제 바꾸기' });
    assert(!(await pick.isChecked()), '처음부터 골라져 있어요');
    await button(review, '0개 저장').click();
    await review.getByText('바꿀 일정을 골라 주세요.').waitFor();
    same(await dates(), [['파일 과제', day(6)], ['파일 중간고사', day(12)]], '고르기 전 일정');
    await pick.check();
    await button(review, '1개 저장').click();
    await closed(page);
    same(await dates(), [['파일 과제', day(7)], ['파일 중간고사', day(12)]], '바꾼 뒤 일정');
    same(await used(), 2, '쓴 횟수');
  });

  await step('달력 파일이 아니면 이유를 알리고 그대로, 파일 고르기는 Tab으로 감', async () => {
    await choose('<!doctype html><title>로그인</title>');
    const add = dialog(page, '공지 붙여넣기');
    await add.getByText('캘린더 파일이 아니거나').waitFor();
    same((await itemsOf(page)).length, 2, '일정 수');
    await page.getByLabel('공지 글').focus();
    let reached = false;
    for (let i = 0; i < 6 && !reached; i++) {
      await page.keyboard.press('Tab');
      reached = await page.evaluate(() => document.activeElement.type === 'file');
    }
    assert(reached, 'Tab으로 파일 고르기에 갈 수 없어요');
    await button(add, '닫기').click();
    await closed(page);
  });

  await step('확인하지 않은 줄과 바뀐 일정은 남고, 횟수 없이 저장됨', async () => {
    const file = calendar([
      ['event-assignment-1', '파일 과제 [알고리즘]', day(8)],
      ['exam-7', '파일 기말고사 [알고리즘]', day(20)],
      ['event-assignment-8', '긴 과제 [알고리즘]', day(14), `DTEND;TZID=Asia/Seoul:${stamp(day(15))}T235900`],
    ]);
    await choose(file);
    await review.locator('.review', { hasText: '긴 과제' }).getByText('끝나는 때가').waitFor();
    await button(review, '1개 저장').click();
    await left.getByText('1개를 저장했어요.').waitFor();
    same([await left.locator('.review').count(), await left.locator('.changed li').count()], [1, 1], '[남은 줄, 바뀐 줄]');
    same(await used(), 3, '쓴 횟수');
    await left.getByRole('checkbox', { name: '파일 과제 바꾸기' }).check();
    await button(left, '긴 과제 이대로 맞아요').click();
    await button(left, '2개 저장').click();
    await closed(page);
    await page.getByText('3개를 저장했어요.').waitFor();
    same(await dates(), [['파일 과제', day(8)], ['파일 중간고사', day(12)], ['긴 과제', day(14)], ['파일 기말고사', day(20)]], '저장한 일정');
    same(await used(), 3, '남은 줄을 저장한 뒤 횟수');
    await choose(file);
    await review.getByText('새로 바뀐 일정이 없어요.').waitFor();
    await review.locator('.modal-foot').getByRole('button', { name: '닫기' }).click();
    await closed(page);
  });

  await step('파일 속 표식이 어떤 요청에도 없음', async () => {
    page.context().off('request', record);
    same(sent.filter((each) => each.includes('/api/imports ')).length, 3, '가져오기 요청 수');
    same(sent.filter((each) => each.includes(MARK)).length, 0, '표식이 든 요청 수');
  });
}

/** 모든 종류의 화면을 열어 보고, 끼워 넣은 스크립트가 막히는지 본다. */
async function siteSteps() {
  const page = await open();
  current = page;
  await step('첫 화면 체험, 글, 없는 주소가 열리고 끼워 넣은 스크립트는 실행되지 않음', async () => {
    const sitemap = await (await page.request.get(`${base}/sitemap-0.xml`)).text();
    const paths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => new URL(url).pathname);
    assert(paths.length >= 3, `사이트맵의 주소 ${paths.length}개`);
    for (const each of [...paths, '/none/', '/app/']) {
      const response = await page.goto(base + each);
      same(response.status(), each === '/none/' ? 404 : 200, `${each} 응답`);
      const header = response.headers()['content-security-policy'] ?? '';
      assert(header.includes("frame-ancestors 'none'"), `${each}에 CSP 헤더가 없어요`);
      const policy = await page.locator('meta[http-equiv="content-security-policy" i]').getAttribute('content');
      assert(policy.includes("script-src 'self'") && !policy.includes('unsafe'), `${each}의 CSP: ${policy}`);
      await page.locator('h1').first().waitFor();
    }
    await page.goto(`${base}/`);
    await page.locator('#demo-text').fill(`기말고사: ${korean(day(9))} 15:00`);
    await page.locator('#demo-result .found-title', { hasText: '기말고사' }).waitFor();
    same(violations, [], 'CSP 위반');

    const ran = await page.evaluate(async () => {
      const script = document.createElement('script');
      script.textContent = 'window.injected = true';
      document.body.append(script);
      const box = document.createElement('div');
      box.innerHTML = '<img src="/none.png" onerror="window.injected = true">';
      document.body.append(box);
      await new Promise((resolve) => setTimeout(resolve, 500));
      return window.injected === true;
    });
    assert(!ran, '끼워 넣은 스크립트가 실행됐어요');
    assert(violations.length >= 2, 'CSP가 막은 기록이 없어요');
    violations.length = 0;
  });
  await page.context().close();
}

async function flow() {
  await siteSteps();
  const page = await open();
  current = page;
  if (!(await step('계정 A 가입과 복구 코드', () => signUp(page, a, invites[0])))) return;

  await step('일정 직접 추가', async () => {
    await button(page, '직접 추가').click();
    const form = dialog(page, '일정 추가');
    await form.getByRole('radio', { name: '과제' }).check();
    await form.getByLabel('제목').fill('과제 1');
    await form.getByLabel('과목', { exact: true }).fill('운영체제');
    await form.getByLabel('마감 날짜').fill(day(3));
    await form.getByLabel('시각').fill('23:59');
    await button(form, '저장').click();
    await closed(page);
    await page.locator('.row', { hasText: '과제 1' }).waitFor();
    same((await itemsOf(page)).length, 1, '저장된 일정 수');
  });

  // 붙여넣기부터 저장까지 나가는 모든 요청을 모은다.
  const sent = [];
  const record = (request) => sent.push({ method: request.method(), url: request.url(), body: request.postData() ?? '' });
  page.context().on('request', record);
  const review = dialog(page, '읽은 일정 확인');
  const left = dialog(page, '남은 줄 확인');
  const quiz = review.locator('.review', { hasText: '퀴즈 2' });

  await step('공지를 붙여 넣어 2건 찾기, 저장 전에는 그대로', async () => {
    await button(page, '공지 붙여넣기').click();
    await page.getByLabel('공지 글').fill(NOTICE);
    await page.getByLabel('과목', { exact: true }).fill('자료구조');
    await button(page, '일정 찾기').click();
    await review.getByText('일정 2개를 찾았어요.').waitFor();
    same(await review.locator('.review').count(), 2, '찾은 줄 수');
    assert((await review.locator('.skipped li').allTextContents()).join().includes(MARK2), '뺀 줄에 둘째 표식이 없어요');
    const exam = await review.locator('.review', { hasText: '중간고사' }).innerText();
    const [, m, d] = day(9).split('-').map(Number);
    assert(exam.includes(`${m}/${d}(`) && exam.includes('15:00') && exam.includes('시험'), `시험 줄: ${exam}`);
    same((await itemsOf(page)).length, 1, '저장 전 일정 수');
  });

  await step('확인 필요한 줄은 저장이 막힘', async () => {
    assert((await quiz.innerText()).includes('확인 필요'), '퀴즈 줄에 확인 필요가 없어요');
    await button(review, '1개 저장').waitFor();
    await review.getByText('확인 안 한 1개는 저장한 뒤에 이어서 확인할 수 있어요.').waitFor();
    await button(review, '중간고사 빼기').count().then((n) => same(n, 0, '접힌 줄의 빼기 버튼'));
    await review.locator('.review', { hasText: '중간고사' }).locator('.what').click();
    await button(review, '중간고사 빼기').click();
    await button(review, '0개 저장').click();
    await review.getByText('저장할 수 있는 줄이 없어요').waitFor();
    same((await itemsOf(page)).length, 1, '막힌 뒤 일정 수');
    await button(review, '중간고사 다시 넣기').click();
    await button(review, '퀴즈 2 이대로 맞아요').click();
    await button(review, '2개 저장').waitFor();
  });

  await step('저장하면 목록에 보임', async () => {
    await button(review, '2개 저장').click();
    await closed(page);
    await page.locator('.next-title', { hasText: '중간고사' }).waitFor();
    await page.locator('.row', { hasText: '퀴즈 2' }).waitFor();
    same(await page.locator('.d-day').innerText(), 'D-9', '다음 시험 D-day');
    same((await itemsOf(page)).length, 3, '저장 뒤 일정 수');
  });

  await step('붙여넣은 원문이 어떤 요청에도 없음', async () => {
    page.context().off('request', record);
    same(sent.filter(({ method, url }) => method === 'POST' && url.endsWith('/api/imports')).length, 1, '가져오기 요청 수');
    const leaked = sent.filter(({ url, body }) =>
      [MARK, MARK2].some((mark) => body.includes(mark) || decodeURIComponent(url).includes(mark)),
    );
    same(leaked.length, 0, '표식이 든 요청 수');
    const kept = await page.evaluate(
      (marks) => {
        const stored = JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href, history.state]);
        return marks.some((mark) => stored.includes(mark));
      },
      [MARK, MARK2],
    );
    assert(!kept, '브라우저 저장소나 주소에 원문이 남았어요');
  });

  await step('시험과 과제 거르기', async () => {
    await button(page, '과제').click();
    same(await button(page, '과제').getAttribute('aria-pressed'), 'true', '과제 버튼');
    same([await page.locator('.next-exam').count(), await page.locator('.row').count()], [0, 1], '과제만 볼 때 [다음 시험, 줄]');
    await button(page, '시험').click();
    same([await page.locator('.next-exam').count(), await page.locator('.row').count()], [1, 1], '시험만 볼 때 [다음 시험, 줄]');
    await button(page, '전체').click();
    same(await page.locator('.row').count(), 2, '전체 줄');
  });

  await step('달력에서 날짜 누르기', async () => {
    await button(page, '달력').click();
    const target = day(9);
    if (!day(0).startsWith(target.slice(0, 7))) await button(page, '다음 달').click();
    const [, m, d] = target.split('-').map(Number);
    const cell = page.getByRole('button', { name: new RegExp(`^${m}월 ${d}일 .요일, 시험 1개`) });
    same((await cell.innerText()).replace(/\s+/g, ' ').trim(), `${d} 시험 1`, '달력 칸 글자');
    await cell.click();
    await page.locator('.day-items .row', { hasText: '중간고사' }).waitFor();
    await button(page, '목록').click();
  });

  await step('새로고침 뒤에도 그대로', async () => {
    await page.reload();
    await page.locator('.next-title', { hasText: '중간고사' }).waitFor();
    same(await page.locator('.row').count(), 2, '새로고침 뒤 줄');
  });

  await step('그리다가 오류가 나면 안내가 보이고, 다시 열면 돌아옴', async () => {
    const broken = (route) => route.fulfill({ json: { items: [{ id: 'x', kind: 'exam' }] } });
    await page.route('**/api/items', broken);
    await page.reload();
    await page.getByRole('heading', { name: '문제가 생겼어요' }).waitFor();
    await page.unroute('**/api/items', broken);
    await button(page, '다시 열기').click();
    await page.locator('.next-title', { hasText: '중간고사' }).waitFor();
  });

  const texts = async (each) => [
    await each.locator('.d-day').innerText(),
    await each.locator('.today h1').innerText(),
    ...(await each.locator('.row').allInnerTexts()),
  ];
  await step('다른 기기(미국 시간대, 360px)에서 같은 목록과 D-day', async () => {
    const phone = await open({ viewport: { width: 360, height: 740 }, timezoneId: 'America/Los_Angeles' });
    current = phone;
    try {
      await logIn(phone, a);
      await phone.locator('.next-title', { hasText: '중간고사' }).waitFor();
      same(await phone.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'America/Los_Angeles', '시간대');
      same(await texts(phone), await texts(page), '미국 시간대 화면');
    } finally {
      if (failures.length > 0) await phone.screenshot({ path: path.join(OUT, 'phone.png') }).catch(() => {});
    }
  });

  const phone = current;
  await step('360px에서 가로로 넘치지 않음', async () => {
    const fits = async (what) => {
      const over = await phone.evaluate(() => [
        document.documentElement.scrollWidth - window.innerWidth,
        ...[...document.querySelectorAll('dialog')].map((each) => each.scrollWidth - each.clientWidth),
      ]);
      assert(over.every((each) => each <= 0), `${what}에서 ${over}px 넘쳐요`);
    };
    same(await phone.evaluate(() => window.innerWidth), 360, '화면 너비');
    await fits('목록');
    await button(phone, '달력').click();
    await fits('달력');
    await button(phone, '목록').click();
    await button(phone, '+ 추가').click();
    await fits('추가 창');
    await button(phone, '닫기').click();
    await closed(phone);
    await button(phone, '설정').click();
    await fits('설정');
    await button(phone, '닫기').click();
    await closed(phone);
    await button(phone, '공지 붙여넣기').click();
    await fits('붙여넣기');
    await phone.getByLabel('공지 글').fill(NOTICE);
    await button(phone, '일정 찾기').click();
    await button(phone, '퀴즈 2 이대로 맞아요').waitFor();
    await fits('확인 화면');
    await phone.locator('.review .what').first().click();
    await fits('줄을 연 확인 화면');
  });

  await step('쓰던 붙여넣기는 묻고 닫음', async () => {
    await button(phone, '닫기').click();
    await button(phone, '계속 쓰기').click();
    await phone.keyboard.press('Escape');
    await button(phone, '버리고 닫기').click();
    await closed(phone);
    same((await itemsOf(phone)).length, 3, '버린 뒤 일정 수');
    await phone.context().close();
  });
  current = page;

  await step('키보드만으로 일정 추가', async () => {
    const press = (key) => page.keyboard.press(key);
    const focused = () =>
      page.evaluate(() => {
        const el = document.activeElement;
        return el.getAttribute('name') ?? el.textContent.trim();
      });
    const tabTo = async (name) => {
      for (let i = 0; i < 40; i++) {
        if ((await focused()) === name) return;
        await press('Tab');
      }
      throw new Error(`Tab으로 "${name}"에 갈 수 없어요 (지금: ${await focused()})`);
    };
    await page.evaluate(() => document.activeElement?.blur());
    await tabTo('+ 추가');
    await press('Enter');
    await dialog(page, '일정 추가').waitFor();
    await tabTo('kind');
    await press('ArrowRight');
    await tabTo('title');
    await page.keyboard.type('키보드 과제');
    await tabTo('courseName');
    await page.keyboard.type('운영체제');
    await tabTo('dueDate');
    // 날짜 칸의 연·월·일 순서는 브라우저 언어를 따른다.
    const [y, m, d] = day(5).split('-');
    const order = await page.evaluate(() =>
      new Intl.DateTimeFormat(navigator.language).formatToParts(0).map(({ type }) => type).filter((type) => type !== 'literal'),
    );
    const typeDate = async (parts) => {
      for (const [i, part] of parts.entries()) {
        await page.keyboard.type({ year: y, month: m, day: d }[part]);
        // 네 자리 연도 뒤에는 스스로 넘어가지 않는다.
        if (part === 'year' && i < parts.length - 1) await press('ArrowRight');
      }
    };
    const value = () => page.locator('[name=dueDate]').inputValue();
    await typeDate(order);
    if ((await value()) !== day(5)) {
      // 브라우저 화면 언어와 문서 언어가 다르면 월/일/연도 순서다.
      for (let i = 0; i < 3; i++) await press('ArrowLeft');
      await typeDate(['month', 'day', 'year']);
    }
    same(await value(), day(5), '키보드로 적은 날짜');
    await tabTo('저장');
    await press('Enter');
    await closed(page);
    await page.locator('.row.assignment', { hasText: '키보드 과제' }).waitFor();
  });

  await step('확인 안 한 줄은 저장되지 않고 남음', async () => {
    const before = (await itemsOf(page)).length;
    await button(page, '공지 붙여넣기').click();
    await page
      .getByLabel('공지 글')
      .fill(`기말고사: ${korean(day(30))} 15:00\n\n퀴즈 3: ${korean(day(32))} 3시\n\n퀴즈 4: ${korean(day(34))} 3시`);
    await page.getByLabel('과목', { exact: true }).fill('자료구조');
    await button(page, '일정 찾기').click();
    await review.getByText('확인 안 한 2개는 저장한 뒤에 이어서 확인할 수 있어요.').waitFor();
    await button(review, '1개 저장').click();
    await left.getByText('1개를 저장했어요.').waitFor();
    await left.getByText('남은 줄은 확인하면 무료 횟수 없이 넣을 수 있어요.').waitFor();
    same(await left.locator('.review .title').allInnerTexts(), ['퀴즈 3', '퀴즈 4'], '남은 줄');
    const titles = (await itemsOf(page)).map(({ title }) => title);
    same([titles.length, titles.includes('기말고사'), titles.includes('퀴즈 3')], [before + 1, true, false], '[일정 수, 기말고사, 퀴즈 3]');
    await button(left, '닫기').click();
    await left.getByText('남은 2개는 아직 저장하지 않았어요.').waitFor();
    await button(left, '계속 쓰기').click();
  });

  await step('남은 줄은 횟수 없이 저장되고, 응답이 끊기거나 실패해도 두 번 저장되지 않음', async () => {
    const used = async () => (await call(page, 'GET', '/api/me')).body.imports.used;
    const [before, count] = [await used(), (await itemsOf(page)).length];
    await button(left, '퀴즈 3 이대로 맞아요').click();
    await button(left, '퀴즈 4 이대로 맞아요').click();
    // 서버는 저장했는데 응답만 끊긴다.
    let posts = 0;
    const cut = async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      posts++;
      await route.fetch();
      await route.abort();
    };
    await page.route('**/api/items', cut);
    await button(left, '2개 저장').click();
    await left.getByText('저장됐는지 확인하지 못했어요.').waitFor();
    await page.unroute('**/api/items', cut);
    same([posts, await left.locator('.review').count()], [1, 2], '[보낸 요청, 남은 줄]');
    // 다시 누르면 첫 줄은 저장된 것을 알아보고, 둘째 줄은 서버가 거절한다.
    const refuse = (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      return route.fulfill({ status: 409, json: { error: { code: 'limit_reached', message: '지금은 저장할 수 없어요.' } } });
    };
    await page.route('**/api/items', refuse);
    await button(left, '저장 다시 확인하기').click();
    await left.getByText('지금은 저장할 수 없어요.').waitFor();
    await page.unroute('**/api/items', refuse);
    same(await left.locator('.review .title').allInnerTexts(), ['퀴즈 4'], '실패한 뒤 남은 줄');
    await left.getByText('2개를 저장했어요.').waitFor();
    await button(left, '1개 저장').click();
    await closed(page);
    await page.getByText('3개를 저장했어요.').waitFor();
    const titles = (await itemsOf(page)).map(({ title }) => title).filter((title) => /퀴즈 [34]/.test(title));
    same([titles, (await itemsOf(page)).length], [['퀴즈 3', '퀴즈 4'], count + 2], '[저장한 줄, 일정 수]');
    same(await used(), before, '쓴 횟수');
  });

  const other = await open();
  current = other;
  const hasB = await step('계정 B 가입', () => signUp(other, b, invites[1]));
  if (hasB) {
    await step('B는 A의 일정을 볼 수도 고칠 수도 지울 수도 없음', async () => {
      const before = await itemsOf(page);
      same(await itemsOf(other), [], 'B의 목록');
      for (const { id } of before) {
        for (const [method, body] of [['GET'], ['PATCH', { title: '바꿔치기' }], ['DELETE']]) {
          same((await call(other, method, `/api/items/${id}`, body)).status, 404, `${method} 응답`);
        }
      }
      same(await itemsOf(page), before, 'A의 일정');
    });
    current = other;
    await fileSteps(other);
  }

  current = page;
  await step('여섯 번째 가져오기는 403과 안내', async () => {
    const item = { kind: 'assignment', title: '가져온 과제', courseName: '운영체제', dueDate: day(20), dueTime: null, place: '', scope: '', submitMethod: '' };
    // 앞에서 화면으로 두 번 가져왔다.
    for (let i = 3; i <= 5; i++) {
      const done = await call(page, 'POST', '/api/imports', { id: randomUUID(), items: [{ ...item, title: `가져온 과제 ${i}` }] });
      same([done.status, done.body.imports?.used], [201, i], `${i}번째 가져오기`);
    }
    // 화면은 아직 두 번만 쓴 줄 안다.
    await button(page, '공지 붙여넣기').click();
    await page.getByLabel('공지 글').fill(NOTICE);
    await page.getByLabel('과목', { exact: true }).fill('자료구조');
    await button(page, '일정 찾기').click();
    const answered = page.waitForResponse((response) => response.url().endsWith('/api/imports'));
    await button(page, '1개 저장').click();
    same((await answered).status(), 403, '여섯 번째 응답');
    await page.getByText('직접 입력은 계속 무료로').waitFor();
    same(await review.locator('.review').count(), 2, '한도 뒤에 남은 줄');
    await button(page, '직접 입력하기').click();
    await dialog(page, '일정 추가').waitFor();
    await button(page, '닫기').click();
    await review.waitFor();
    await button(page, '닫기').click();
    await button(page, '버리고 닫기').click();
    await closed(page);
    same((await itemsOf(page)).length, 10, '한도 뒤 일정 수');
  });

  await step('로그아웃과 틀린 비밀번호', async () => {
    await logOut(page);
    same((await call(page, 'GET', '/api/items')).status, 401, '로그아웃 뒤 응답');
    await logIn(page, a, 'wrong-password-1');
    await refused(page);
    assert(await page.getByRole('heading', { name: '로그인', exact: true }).isVisible(), '로그인 화면에 있지 않아요');
  });

  await step('복구 코드로 비밀번호 바꾸기', async () => {
    const [old] = a.passwords;
    const used = a.recovery;
    a.passwords.push(secret());
    await button(page, '비밀번호를 잊었어요').click();
    await page.getByLabel('이메일').fill(a.email);
    await page.getByLabel('복구 코드').fill(used);
    await page.getByLabel('새 비밀번호', { exact: true }).fill(a.passwords.at(-1));
    await button(page, '비밀번호 바꾸기').click();
    await page.getByRole('heading', { name: '복구 코드를 적어 두세요' }).waitFor();
    a.recovery = (await page.locator('code.recovery').innerText()).trim();
    assert(a.recovery !== used, '복구 코드가 바뀌지 않았어요');
    await page.getByLabel('적어 두었어요').check();
    await button(page, '일정 보러 가기').click();
    await page.locator('.next-title', { hasText: '중간고사' }).waitFor();
    await logOut(page);
    await logIn(page, a, old);
    await refused(page);
    await logIn(page, a);
    await page.locator('.next-title', { hasText: '중간고사' }).waitFor();
  });

  await step('탈퇴한 뒤에는 로그인되지 않음', async () => {
    await button(page, '설정').click();
    await button(page, '탈퇴하기').click();
    await page.getByLabel('비밀번호 확인', { exact: true }).fill(a.passwords.at(-1));
    await button(page, '모두 지우고 탈퇴').click();
    await page.getByText('탈퇴했어요.').waitFor();
    await logIn(page, a);
    await refused(page);
    a.deleted = true;
    if (hasB) same((await call(other, 'GET', '/api/me')).body.user?.email, b.email, 'A가 탈퇴한 뒤 B');
  });

  await step('흐름 전체에서 CSP가 막은 것이 없음', async () => same(violations, [], 'CSP 위반'));
}

try {
  await flow();
} catch (error) {
  failures.push('흐름');
  console.log(`실패 흐름이 중간에 멈췄어요 - ${hideSecrets(String(error?.message ?? error)).split('\n')[0]}`);
} finally {
  stopped = '';
  for (const [name, account] of [['A', a], ['B', b]]) {
    try {
      console.log(`정리 계정 ${name}: ${await removeAccount(account)}`);
    } catch (error) {
      failures.push(`계정 ${name} 정리`);
      console.log(`실패 계정 ${name} 정리: ${account.email} - ${hideSecrets(String(error?.message ?? error)).split('\n')[0]}`);
    }
  }
  await browser.close().catch(() => {});
}

const passed = count - failures.filter((name) => name !== '흐름' && !name.endsWith('정리')).length;
console.log(`\n${count}단계 중 ${passed}단계 통과, 실패 ${failures.length}개 (${Math.round((Date.now() - started) / 1000)}초)`);
process.exit(failures.length > 0 ? 1 : 0);
