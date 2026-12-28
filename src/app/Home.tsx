import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildAgenda } from '../../shared/agenda';
import { kstNow, weekday } from '../../shared/kst';
import type { Course, Item, ItemInput, Me } from '../../shared/types';
import { Agenda } from './Agenda';
import { ApiFailure, api, confirmed, isSignedOut, isUnsure, messageOf } from './api';
import { ReloginDialog } from './AuthScreen';
import { changedFields } from './draft';
import { ItemForm } from './ItemForm';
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

type Dialog = { name: 'item'; item?: Item } | { name: 'settings' } | null;

export function Home({
  email,
  initialNotice,
  onSignedOut,
  onAccountChanged,
}: {
  email: string;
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
  const [dialog, setDialog] = useState<Dialog>(null);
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

  // 적던 일정이 있으면 창을 닫은 뒤에 계정을 바꾼다.
  const drafting = dialog?.name === 'item';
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

  async function create(input: ItemInput): Promise<Item> {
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
      if (isUnsure(error)) unsure.current = known ?? new Set((items ?? []).map(({ id }) => id));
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
      setNotice({ text: '저장했어요.' });
    }
    setDialog(null);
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

  const agenda = useMemo(() => buildAgenda(items ?? [], now), [items, now]);

  const openAdd = () => setDialog({ name: 'item' });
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
          <Button look="primary" onClick={openAdd}>
            + 추가
          </Button>
        )}
      </div>

      {items ? (
        items.length > 0 ? (
          <Agenda
            agenda={agenda}
            today={now.date}
            onOpen={(item) => setDialog({ name: 'item', item })}
            onToggle={toggle}
          />
        ) : (
          <div className="empty">
            <p>시험이나 과제를 넣으면 급한 순서로 보여 드려요.</p>
            <Button look="primary" onClick={openAdd}>
              첫 일정 추가
            </Button>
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
          courses={courses ?? []}
          today={now.date}
          onSave={(input) => save(input, dialog.item)}
          onDelete={dialog.item && (() => remove(dialog.item!))}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.name === 'settings' && (
        <Settings
          email={me?.user.email ?? email}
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
          onDone={() => finish(true)}
          onClose={() => finish(false)}
        />
      )}
    </main>
  );
}
