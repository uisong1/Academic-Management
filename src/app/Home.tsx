import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildAgenda } from '../../shared/agenda';
import { kstNow, weekday } from '../../shared/kst';
import type { Course, Item, ItemInput, Me } from '../../shared/types';
import { Agenda } from './Agenda';
import { ApiFailure, api, isSignedOut, messageOf } from './api';
import { ReloginDialog } from './AuthScreen';
import { ItemForm } from './ItemForm';
import { Settings, type Authed } from './Settings';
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

const FIELDS = ['kind', 'title', 'courseName', 'dueDate', 'dueTime', 'place', 'scope', 'submitMethod'] as const;

type Dialog = { name: 'item'; item?: Item } | { name: 'settings' } | null;

export function Home({
  email,
  onSignedOut,
  onAccountChanged,
}: {
  email: string;
  onSignedOut: (notice?: string) => void;
  onAccountChanged: (email: string) => void;
}) {
  const now = useKstNow();
  const { asking, authed, finish } = useRelogin();
  const [me, setMe] = useState<Me | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [loadError, setLoadError] = useState('');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState<{ text: string; undo?: Item; failed?: boolean } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // 바꾸는 중에 받은 옛 목록이 새 내용을 덮어쓰지 않게 센다.
  const changes = useRef(0);
  // 저장하는 중인 완료 표시와, 마지막에 누른 값.
  const toggling = useRef(new Map<string, boolean>());
  // 응답이 끊겨 저장됐는지 모르는 새 일정이 있으면, 그때 알고 있던 일정 번호.
  const unsure = useRef<Set<string> | null>(null);

  const reload = useCallback(async () => {
    const before = changes.current;
    const [nextMe, list, courseList] = await authed(() =>
      Promise.all([
        api<Me>('GET', '/api/me'),
        api<{ items: Item[] }>('GET', '/api/items'),
        api<{ courses: Course[] }>('GET', '/api/courses'),
      ]),
    );
    // 다른 탭에서 계정을 바꿨으면 처음부터 다시 그린다.
    if (nextMe.user.email !== email) return onAccountChanged(nextMe.user.email);
    if (before !== changes.current) return;
    setMe(nextMe);
    setItems(list.items);
    setCourses(courseList.courses);
    setLoadError('');
  }, [authed, email, onAccountChanged]);

  const load = useCallback(() => {
    setLoadError('');
    reload().catch((error) => setLoadError(messageOf(error)));
  }, [reload]);

  /** 이미 보이는 목록이 있으므로 실패해도 그대로 둔다. */
  const refresh = useCallback(() => reload().catch(() => {}), [reload]);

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
    // 실패는 직접 닫을 때까지 남긴다.
    if (!notice || notice.failed) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(refocus, [notice]);

  /** 목록을 바꾸는 일의 앞뒤를 세고, 끝나면 과목 개수까지 다시 받는다. */
  async function change(task: () => Promise<void>) {
    changes.current++;
    try {
      await task();
    } finally {
      changes.current++;
    }
    void refresh();
  }

  const put = (saved: Item) =>
    setItems((list) => [...(list ?? []).filter(({ id }) => id !== saved.id), saved]);

  async function create(input: ItemInput): Promise<Item> {
    const known = unsure.current;
    if (known) {
      const { items: list } = await authed(() => api<{ items: Item[] }>('GET', '/api/items'));
      const saved = list.find((item) => !known.has(item.id) && FIELDS.every((name) => item[name] === input[name]));
      unsure.current = null;
      if (saved) return saved;
    }
    try {
      return (await authed(() => api<{ item: Item }>('POST', '/api/items', input))).item;
    } catch (error) {
      if (error instanceof ApiFailure && error.status === 0) {
        unsure.current = known ?? new Set((items ?? []).map(({ id }) => id));
      }
      throw error;
    }
  }

  async function save(input: ItemInput, original?: Item) {
    // 바꾼 칸만 보내서 다른 기기에서 고친 칸을 덮어쓰지 않는다.
    const changed = original && FIELDS.filter((name) => input[name] !== original[name]);
    if (changed?.length !== 0) {
      await change(async () => {
        if (!changed) return put(await create(input));
        const patch = Object.fromEntries(changed.map((name) => [name, input[name]]));
        put((await authed(() => api<{ item: Item }>('PATCH', `/api/items/${original.id}`, patch))).item);
      });
      setNotice({ text: '저장했어요.' });
    }
    setDialog(null);
  }

  async function remove(item: Item) {
    await change(async () => {
      try {
        await authed(() => api('DELETE', `/api/items/${item.id}`));
      } catch (error) {
        // 이미 지워진 일정이면 바라던 결과다.
        if (!(error instanceof ApiFailure && error.status === 404)) throw error;
      }
      setItems((list) => list && list.filter(({ id }) => id !== item.id));
    });
    setNotice({ text: '지웠어요.' });
    setDialog(null);
  }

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
      setNotice({ text: `“${item.title}” 표시를 저장하지 못했어요. ${messageOf(error)}`, failed: true });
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
            {notice.failed && (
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
          courses={courses}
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
          hasItems={!!items?.length}
          authed={authed}
          reload={refresh}
          onSignedOut={onSignedOut}
          onClose={() => setDialog(null)}
        />
      )}
      {asking && <ReloginDialog email={email} onDone={() => finish(true)} onClose={() => finish(false)} />}
    </main>
  );
}
