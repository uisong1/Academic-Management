import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildAgenda, examClashes } from '../../shared/agenda';
import { formatDate, kstNow, weekday } from '../../shared/kst';
import { FREE_IMPORTS } from '../../shared/types';
import type { Course, ImportItem, ImportUpdate, Item, ItemInput, Kind, Me } from '../../shared/types';
import { Agenda } from './Agenda';
import { ApiFailure, api, confirmed, isSignedOut, isUnsure, messageOf } from './api';
import { ReloginDialog } from './AuthScreen';
import { changedFields } from './draft';
import { ItemForm } from './ItemForm';
import { MonthCalendar } from './MonthCalendar';
import { EMPTY_PASTE, afterImport, withoutSaved } from './pasteDraft';
import { PasteImport } from './PasteImport';
import { FEED_UNSURE } from './CalendarFeed';
import { leaving, paidReturn, waitForPass, type Paying } from './payment';
import { dropStaleDevice } from './push';
import { Settings, type Authed } from './Settings';
import { createSync } from './sync';
import { Button } from './ui';

const NOTICE_MS = 8_000;

/** 분이 바뀌거나 화면으로 돌아오면 한국 시각을 다시 읽는다. */
function useKstNow() {
  const [now, setNow] = useState(() => kstNow(Date.now()));
  useEffect(() => {
    let timer: number;
    const tick = () => {
      clearTimeout(timer);
      setNow(kstNow(Date.now()));
      timer = window.setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    };
    tick();
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
  return now;
}

/** 로그인이 끊기면 창을 띄우고, 다시 로그인하면 하던 요청을 이어서 보낸다. */
function useRelogin() {
  const [asking, setAsking] = useState(false);
  const waiting = useRef<{ promise: Promise<void>; settle: (signedIn: boolean) => void } | null>(null);

  const authed = useCallback<Authed>(async (run) => {
    try {
      return await run();
    } catch (error) {
      if (!isSignedOut(error)) throw error;
    }
    if (!waiting.current) {
      let settle!: (signedIn: boolean) => void;
      const promise = new Promise<void>((resolve, reject) => {
        settle = (signedIn) =>
          signedIn
            ? resolve()
            : reject(new ApiFailure(401, 'unauthenticated', '로그인이 끊겼어요. 다시 누르면 로그인할 수 있어요.'));
      });
      waiting.current = { promise, settle };
      setAsking(true);
    }
    await waiting.current.promise;
    return run();
  }, []);

  const finish = useCallback((signedIn: boolean) => {
    waiting.current?.settle(signedIn);
    waiting.current = null;
    setAsking(false);
  }, []);

  return { asking, authed, finish };
}

type Dialog =
  // fromPaste: 붙여넣기를 하다가 직접 입력하러 왔다. 그만두면 붙여넣기로 돌아간다.
  { name: 'item'; item?: Item; fromPaste?: boolean } | { name: 'paste' } | { name: 'settings' } | null;

const FILTERS = [
  ['all', '전체'],
  ['exam', '시험'],
  ['assignment', '과제'],
] as const;
const VIEWS = [
  ['list', '목록'],
  ['month', '달력'],
] as const;

/** 하나만 고르는 글자 버튼 묶음 */
function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="choice">
      {options.map(([name, text]) => (
        <button key={name} type="button" aria-pressed={value === name} onClick={() => onChange(name)}>
          {text}
        </button>
      ))}
    </div>
  );
}

export function Home({
  email,
  contactEmail,
  initialNotice,
  onSignedOut,
  onAccountChanged,
}: {
  email: string;
  contactEmail: string;
  initialNotice?: string;
  onSignedOut: (notice?: string) => void;
  onAccountChanged: (email: string) => void;
}) {
  const now = useKstNow();
  const { asking, authed, finish } = useRelogin();
  const [me, setMe] = useState<Me | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [paying, setPaying] = useState<Paying>(() => (paidReturn() ? 'checking' : null));
  const [dialog, setDialog] = useState<Dialog>(paying ? { name: 'settings' } : null);
  const [paste, setPaste] = useState(EMPTY_PASTE);
  const [filter, setFilter] = useState<'all' | Kind>('all');
  const [view, setView] = useState<'list' | 'month'>('list');
  const [notice, setNotice] = useState<{ text: string; undo?: Item; stays?: boolean } | null>(
    initialNotice ? { text: initialNotice, stays: true } : null,
  );
  // 다른 탭에서 바꿔 로그인한 계정.
  const [otherAccount, setOtherAccount] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // 저장하는 중인 완료 표시와, 마지막에 누른 값.
  const toggling = useRef(new Map<string, boolean>());
  // 응답이 끊겨 저장됐는지 모르는 새 일정이 있으면, 그때 알고 있던 일정 번호.
  const unsure = useRef<Set<string> | null>(null);

  const isSameAccount = useCallback(
    (current: Me) => {
      const same = current.user.email === email;
      setOtherAccount(same ? null : current.user.email);
      return same;
    },
    [email],
  );

  /** 다른 탭에서 계정을 바꿨으면 그 계정의 자료를 건드리지 않게 던진다. */
  const checkAccount = useCallback(async () => {
    const current = await api<Me>('GET', '/api/me');
    if (isSameAccount(current)) return;
    throw new ApiFailure(
      409,
      'other_account',
      `다른 탭에서 ${current.user.email} 계정으로 로그인해서 멈췄어요. ${email} 계정으로 다시 로그인한 뒤 해 주세요.`,
    );
  }, [email, isSameAccount]);

  // email이 바뀌면 Home을 새로 만들므로 처음 것을 계속 쓴다.
  const [{ reload, refresh, change }] = useState(() =>
    createSync({
      load: () =>
        authed(() =>
          Promise.all([
            api<Me>('GET', '/api/me'),
            api<{ items: Item[] }>('GET', '/api/items'),
            api<{ courses: Course[] }>('GET', '/api/courses'),
          ]),
        ),
      apply: ([nextMe, list, courseList]) => {
        if (!isSameAccount(nextMe)) return;
        setMe(nextMe);
        setItems(list.items);
        setCourses(courseList.courses);
        setLoadError('');
      },
      // 로그인 창을 닫았는데 곧바로 다시 띄우지 않는다.
      refreshAfter: (error) => !isSignedOut(error),
    }),
  );

  /** 학기권 상태만 새로 받는다. viaPolar면 서버가 Polar에 물어본다. */
  const readPass = useCallback(
    (viaPolar: boolean) =>
      authed(async () => {
        const mine = await api<Me>('GET', '/api/me');
        if (!isSameAccount(mine)) throw new ApiFailure(409, 'other_account', '다른 탭에서 로그인한 계정이 바뀌었어요.');
        const { pass, billing } =
          viaPolar && !mine.pass && mine.billing.available
            ? await api<Pick<Me, 'pass' | 'billing'>>('POST', '/api/billing/check')
            : mine;
        setMe((current) => current && { ...current, pass, billing });
        return { pass, billing };
      }),
    [authed, isSameAccount],
  );

  // 결제하고 돌아왔다. 주소의 표시는 지우고, 이용권이 켜졌는지는 서버에만 묻는다.
  useEffect(() => {
    if (paying !== 'checking') return;
    history.replaceState(null, '', location.pathname);
    let stopped = false;
    void waitForPass(readPass, () => stopped).then((result) => {
      if (stopped) return;
      setPaying(result === 'late' ? 'late' : null);
      if (result !== 'on') return;
      setNotice({ text: '학기권이 켜졌어요.' });
      void refresh();
    });
    return () => {
      stopped = true;
    };
  }, [paying, readPass, refresh]);

  // 적던 일정이 있으면 창을 닫은 뒤에 계정을 바꾼다.
  const drafting = dialog?.name === 'item' || dialog?.name === 'paste';
  useEffect(() => {
    if (otherAccount && !drafting) onAccountChanged(otherAccount);
  }, [otherAccount, drafting, onAccountChanged]);

  const load = useCallback(() => {
    setLoadError('');
    reload().catch((error) => setLoadError(messageOf(error)));
  }, [reload]);

  const loaded = items !== null;
  useEffect(load, [load]);
  useEffect(() => {
    if (!loaded) return;
    const onVisible = () => document.visibilityState === 'visible' && void refresh();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [loaded, refresh]);

  // 로그인이 바뀌었거나 계속 보내지 못한 기기는 서버가 알림을 꺼 둔다. 까닭은 알 수 없어 꺼진 것만 알린다.
  const checkDevice = useCallback(async () => {
    if (!(await dropStaleDevice())) return;
    const text = '이 기기의 알림이 꺼져 있어요. 설정에서 다시 켤 수 있어요.';
    // 계정이 바뀌었다는 알림이 떠 있으면 뒤에 잇는다.
    setNotice((current) => ({ text: current?.stays ? `${current.text} ${text}` : text, stays: true }));
  }, []);
  useEffect(() => {
    if (loaded) void checkDevice();
  }, [loaded, checkDevice]);

  // 눌렀던 줄이 사라졌으면 초점을 화면 제목에 둔다.
  const refocus = () => {
    if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  };
  const hadDialog = useRef(false);
  useEffect(() => {
    if (hadDialog.current && !dialog) refocus();
    hadDialog.current = !!dialog;
  }, [dialog]);

  useEffect(() => {
    // 실패나 계정이 바뀐 알림은 직접 닫을 때까지 남긴다.
    if (!notice || notice.stays) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(refocus, [notice]);

  const put = (saved: Item) =>
    setItems((list) => [
      ...(list ?? []).filter(({ id }) => id !== saved.id),
      // 저장하는 중인 완료 표시는 그대로 둔다.
      { ...saved, done: toggling.current.get(saved.id) ?? saved.done },
    ]);

  function closePaste() {
    setPaste(EMPTY_PASTE);
    setDialog(null);
  }

  /** 거르기 때문에 방금 저장한 일정이 안 보이지 않게 한다. */
  const reveal = (saved: ItemInput[]) => {
    if (filter !== 'all' && saved.some(({ kind }) => kind !== filter)) setFilter('all');
  };

  async function saveImport(id: string, inputs: ImportItem[], updates: ImportUpdate[]) {
    let listed = true;
    let count = 0;
    const updated = new Set(updates.map(({ itemId }) => itemId));
    const changedItems = (items ?? []).filter((item) => updated.has(item.id));
    await change(() =>
      authed(async () => {
        await checkAccount();
        try {
          const { saved, imports } = await confirmed(
            '저장됐는지 확인하지 못했어요. 다시 눌러도 두 번 저장되지 않아요.',
            () => api<Pick<Me, 'imports'> & { saved: number }>('POST', '/api/imports', { id, items: inputs, updates }),
          );
          count = saved;
          setMe((current) => current && { ...current, imports });
        } catch (error) {
          // 로그인이 끊긴 것만으로는 앞서 보낸 요청이 저장됐는지 알 수 없다.
          if (!isSignedOut(error)) setPaste((current) => ({ ...current, unsure: isUnsure(error) }));
          if (error instanceof ApiFailure && error.code === 'import_limit') {
            // 화면을 연 뒤에 학기권이 끝났을 수도 있다.
            setMe((current) => current && { ...current, pass: null, imports: { used: FREE_IMPORTS, limit: FREE_IMPORTS } });
          }
          throw error;
        }
        // 저장은 끝났다. 목록을 못 받아도 실패로 알리지 않는다.
        try {
          const { items: list } = await api<{ items: Item[] }>('GET', '/api/items');
          setItems(list.map((item) => ({ ...item, done: toggling.current.get(item.id) ?? item.done })));
        } catch {
          listed = false;
        }
      }),
    );
    reveal([...inputs, ...changedItems]);
    const unlisted = '목록을 새로 받지 못했으니 화면을 새로고침해 주세요.';
    const rest = afterImport(paste, count);
    if (rest) {
      // 저장한 수는 창에서 알린다.
      setPaste(rest);
      setNotice(listed ? null : { text: unlisted, stays: true });
      return;
    }
    setNotice({ text: [`${count}개를 저장했어요.`, !listed && unlisted].filter(Boolean).join(' '), stays: !listed });
    closePaste();
  }

  /** 가져온 뒤 남은 것을 직접 추가할 때처럼 하나씩 저장한다. 저장한 줄은 바로 창에서 뺀다. */
  async function saveLeft(saves: { id: string; item: ImportItem }[], updates: ImportUpdate[]) {
    const known = new Set((items ?? []).map(({ id }) => id));
    const message = '저장됐는지 확인하지 못했어요. 다시 눌러도 두 번 저장되지 않아요.';
    const queue = [
      ...updates.map(({ itemId, ...patch }) => ({
        id: itemId,
        send: async () => {
          try {
            return (await api<{ item: Item }>('PATCH', `/api/items/${itemId}`, patch)).item;
          } catch (error) {
            if (!(error instanceof ApiFailure && error.status === 404)) throw error;
            const title = paste.changed.find(({ item }) => item.id === itemId)?.item.title;
            throw new ApiFailure(404, error.code, `“${title}” 일정은 이미 지워졌어요. “바꾸기”를 풀고 다시 저장해 주세요.`);
          }
        },
      })),
      ...saves.map(({ id, item }) => ({ id, send: () => create(item, known) })),
    ];
    let rest = paste;
    await change(() =>
      // 다시 로그인하면 남은 것부터 이어서 저장한다.
      authed(async () => {
        await checkAccount();
        for (let next = queue[0]; next; next = queue[0]) {
          try {
            const saved = await confirmed(message, next.send);
            known.add(saved.id);
            put(saved);
            reveal([saved]);
          } catch (error) {
            if (!isSignedOut(error)) setPaste((current) => ({ ...current, unsure: isUnsure(error) }));
            throw error;
          }
          queue.shift();
          rest = withoutSaved(rest, next.id);
          setPaste(rest);
        }
      }),
    );
    if (rest.rows.some(({ removed }) => !removed)) return;
    setNotice({ text: `${rest.saved}개를 저장했어요.` });
    closePaste();
  }

  /** others: 지금 알고 있는 일정 번호. 여기 없는 똑같은 일정이 생겼으면 앞서 보낸 요청이 저장된 것이다. */
  async function create(input: ImportItem, others = new Set((items ?? []).map(({ id }) => id))): Promise<Item> {
    const known = unsure.current;
    if (known) {
      const { items: list } = await api<{ items: Item[] }>('GET', '/api/items');
      const saved = list.find((item) => !known.has(item.id) && changedFields(item, input).length === 0);
      unsure.current = null;
      if (saved) return saved;
    }
    try {
      return (await api<{ item: Item }>('POST', '/api/items', input)).item;
    } catch (error) {
      if (isUnsure(error)) unsure.current = known ?? new Set(others);
      throw error;
    }
  }

  async function save(input: ItemInput, original?: Item) {
    // 바꾼 칸만 보내서 다른 기기에서 고친 칸을 덮어쓰지 않는다.
    const changed = original && changedFields(input, original);
    if (changed?.length !== 0) {
      await change(() =>
        authed(async () => {
          await checkAccount();
          if (!changed) {
            const message =
              '저장됐는지 확인하지 못했어요. 내용을 바꾸지 않고 저장을 다시 누르면 두 번 저장되지 않아요.';
            return put(await confirmed(message, () => create(input)));
          }
          const patch = Object.fromEntries(changed.map((name) => [name, input[name]]));
          const { item } = await confirmed('저장됐는지 확인하지 못했어요. 저장을 다시 눌러 주세요.', () =>
            api<{ item: Item }>('PATCH', `/api/items/${original.id}`, patch),
          );
          put(item);
        }),
      );
      reveal([input]);
      setNotice({ text: '저장했어요.' });
    }
    // 붙여넣은 글이나 줄이 남아 있으면 이어서 옮겨 적을 수 있게 돌아간다.
    if (dialog?.name === 'item' && dialog.fromPaste && (paste.text.trim() || paste.rows.length > 0 || paste.changed.length > 0)) {
      setDialog({ name: 'paste' });
    }
    else closePaste();
  }

  async function remove(item: Item) {
    await change(async () => {
      try {
        await authed(async () => {
          await checkAccount();
          await confirmed('지워졌는지 확인하지 못했어요. 지우기를 다시 눌러 주세요.', () =>
            api('DELETE', `/api/items/${item.id}`),
          );
        });
      } catch (error) {
        // 이미 지워진 일정이면 바라던 결과다.
        if (!(error instanceof ApiFailure && error.status === 404)) throw error;
      }
      setItems((list) => list && list.filter(({ id }) => id !== item.id));
    });
    setNotice({ text: '지웠어요.' });
    setDialog(null);
  }

  const renameCourse = (course: Course, name: string) =>
    change(async () => {
      await authed(() =>
        confirmed('이름이 바뀌었는지 확인하지 못했어요. 바꾸기를 다시 눌러 주세요.', () =>
          api('PATCH', `/api/courses/${course.id}`, { name }),
        ),
      );
      setCourses((list) => list && list.map((each) => (each.id === course.id ? { ...each, name } : each)));
      setItems((list) => list && list.map((each) => (each.courseId === course.id ? { ...each, courseName: name } : each)));
    });

  const removeCourse = (course: Course) =>
    change(async () => {
      await authed(() =>
        confirmed('지워졌는지 확인하지 못했어요. 지우기를 다시 눌러 주세요.', () =>
          api('DELETE', `/api/courses/${course.id}`),
        ),
      );
      setCourses((list) => list && list.filter(({ id }) => id !== course.id));
    });

  const createFeed = () =>
    change(async () => {
      const { url } = await authed(async () => {
        await checkAccount();
        try {
          return await api<{ url: string }>('POST', '/api/feed');
        } catch (error) {
          // 처리됐는지 모르는 실패는 따로 표시한다. 새로 만들던 중이면 예전 주소가 이미 막혔을 수 있다.
          if (!isUnsure(error)) throw error;
          throw new ApiFailure(error.status, FEED_UNSURE, '주소를 만들었는지 확인하지 못했어요. 다시 눌러 주세요.');
        }
      });
      setMe((current) => current && { ...current, feed: { createdAt: Date.now() } });
      return url;
    });

  const removeFeed = () =>
    change(async () => {
      await authed(async () => {
        await checkAccount();
        await confirmed('꺼졌는지 확인하지 못했어요. 끄기를 다시 눌러 주세요.', () => api('DELETE', '/api/feed'));
      });
      setMe((current) => current && { ...current, feed: null });
    });

  async function buyPass() {
    const { url } = await change(() =>
      authed(async () => {
        await checkAccount();
        return api<{ url: string }>('POST', '/api/billing/checkout');
      }),
    );
    location.assign(url);
    await leaving();
  }

  const refundPass = (id: string) =>
    change(() =>
      authed(async () => {
        await checkAccount();
        const next = await api<Pick<Me, 'pass' | 'billing'>>('POST', '/api/billing/refund', { id });
        setMe((current) => current && { ...current, ...next });
      }),
    );

  async function toggle(item: Item) {
    const done = !item.done;
    const saving = toggling.current.has(item.id);
    toggling.current.set(item.id, done);
    const mark = (value: boolean) =>
      setItems((list) => list && list.map((each) => (each.id === item.id ? { ...each, done: value } : each)));
    mark(done);
    setNotice(done ? { text: '완료했어요.', undo: { ...item, done } } : { text: '되돌렸어요.' });
    if (saving) return;
    let saved = item.done;
    try {
      await change(async () => {
        // 저장하는 사이에 되돌리기를 눌렀으면 그 값까지 저장한다.
        while (saved !== toggling.current.get(item.id)) {
          const next = !saved;
          await authed(() => api('PATCH', `/api/items/${item.id}`, { done: next }));
          saved = next;
        }
      });
    } catch (error) {
      mark(saved);
      const text = isUnsure(error)
        ? `“${item.title}” 표시가 저장됐는지 확인하지 못했어요. 연결을 확인하고 목록을 다시 봐 주세요.`
        : `“${item.title}” 표시를 저장하지 못했어요. ${messageOf(error)}`;
      setNotice({ text, stays: true });
    } finally {
      toggling.current.delete(item.id);
    }
  }

  const shown = useMemo(() => (items ?? []).filter(({ kind }) => filter === 'all' || kind === filter), [items, filter]);
  const agenda = useMemo(() => buildAgenda(shown, now), [shown, now]);
  const clashes = filter === 'assignment' ? [] : examClashes(items ?? [], now.date);

  const openPaste = () => setDialog({ name: 'paste' });
  const openAdd = () => setDialog({ name: 'item' });
  const actions = { today: now.date, onOpen: (item: Item) => setDialog({ name: 'item', item }), onToggle: toggle };
  const [, month, day] = now.date.split('-').map(Number);

  return (
    <main className="home">
      <header className="top">
        <p className="brand">시험과제 달력</p>
        <Button look="text" onClick={() => setDialog({ name: 'settings' })}>
          설정
        </Button>
      </header>
      <div className="today">
        <h1 ref={heading} tabIndex={-1}>
          <span className="visually-hidden">오늘 </span>
          {month}월 {day}일 <span className="weekday">{'일월화수목금토'[weekday(now.date)]}요일</span>
        </h1>
        {items && items.length > 0 && (
          <div className="actions">
            <Button onClick={openPaste}>공지 붙여넣기</Button>
            <Button look="primary" onClick={openAdd}>
              + 추가
            </Button>
          </div>
        )}
      </div>

      {items ? (
        items.length > 0 ? (
          <>
            <div className="toolbar">
              <Choice label="거르기" options={FILTERS} value={filter} onChange={setFilter} />
              <Choice label="보기" options={VIEWS} value={view} onChange={setView} />
            </div>
            {clashes.map(({ date, count }) => (
              <p key={date} className="clash">
                {formatDate(date)}에 시험이 {count}개 있어요.
              </p>
            ))}
            {view === 'list' ? (
              <Agenda
                agenda={agenda}
                left={filter === 'exam' ? '시험이' : filter === 'assignment' ? '과제가' : '일정이'}
                {...actions}
              />
            ) : (
              <MonthCalendar items={shown} {...actions} />
            )}
          </>
        ) : (
          <div className="empty">
            <p>공지를 붙여 넣거나 직접 적으면 급한 순서로 보여 드려요.</p>
            <div className="actions">
              <Button look="primary" onClick={openPaste}>
                공지 붙여넣기
              </Button>
              <Button onClick={openAdd}>직접 추가</Button>
            </div>
          </div>
        )
      ) : loadError ? (
        <div className="empty">
          <p role="alert">일정을 불러오지 못했어요. {loadError}</p>
          <Button look="primary" onClick={load}>
            다시 시도
          </Button>
        </div>
      ) : (
        <p role="status" className="quiet">
          일정을 불러오는 중이에요.
        </p>
      )}

      <div role="status" className="notice">
        {notice && (
          <p>
            <span>{notice.text}</span>
            {notice.undo && (
              <Button look="text" onClick={() => toggle(notice.undo!)}>
                되돌리기
              </Button>
            )}
            {notice.stays && (
              <Button look="text" onClick={() => setNotice(null)}>
                닫기
              </Button>
            )}
          </p>
        )}
      </div>

      {dialog?.name === 'item' && (
        <ItemForm
          initial={dialog.item}
          courseName={dialog.fromPaste ? paste.course : undefined}
          courses={courses ?? []}
          today={now.date}
          onSave={(input) => save(input, dialog.item)}
          onDelete={dialog.item && (() => remove(dialog.item!))}
          onClose={() => setDialog(dialog.fromPaste ? { name: 'paste' } : null)}
        />
      )}
      {dialog?.name === 'paste' && (
        <PasteImport
          draft={paste}
          update={setPaste}
          courses={courses ?? []}
          today={now.date}
          items={items}
          left={!me || me.imports.limit === null ? null : Math.max(0, me.imports.limit - me.imports.used)}
          canBuy={!!me?.billing.available}
          onSave={saveImport}
          onSaveLeft={saveLeft}
          onManual={() => setDialog({ name: 'item', fromPaste: true })}
          onClose={closePaste}
        />
      )}
      {dialog?.name === 'settings' && (
        <Settings
          email={me?.user.email ?? email}
          me={me}
          paying={paying}
          contactEmail={contactEmail}
          onBuy={buyPass}
          onCheck={async () => {
            const { pass } = await readPass(true);
            if (pass) {
              setPaying(null);
              void refresh();
            }
            return !!pass;
          }}
          onRefund={refundPass}
          onCreate={createFeed}
          onRemove={removeFeed}
          courses={courses}
          loadFailed={!!loadError}
          hasItems={items ? items.length > 0 : undefined}
          authed={authed}
          checkAccount={checkAccount}
          onRename={renameCourse}
          onDelete={removeCourse}
          onSignedOut={onSignedOut}
          onClose={() => setDialog(null)}
        />
      )}
      {asking && (
        <ReloginDialog
          email={email}
          drafting={drafting}
          onDone={() => {
            finish(true);
            void checkDevice();
          }}
          onClose={() => finish(false)}
        />
      )}
    </main>
  );
}
