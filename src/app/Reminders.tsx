import { useEffect, useRef, useState } from 'react';
import { formatDate, kstNow } from '../../shared/kst';
import { FREE_OFFSET, OFFSETS, OFFSET_LABELS, type Offset } from '../../shared/reminders';
import type { Reminders as State } from '../../shared/types';
import { ApiFailure, api, confirmed, messageOf } from './api';
import { forgetDevice, isDeviceOn, othersOn, pushSupport, turnOn } from './push';
import type { Authed } from './Settings';
import { Button, ErrorText, useAction } from './ui';

const CALENDAR_HINT = '“캘린더 파일”에서 .ics 파일을 받아 휴대폰 캘린더에 넣으면, 캘린더 앱의 알림을 쓸 수 있어요.';

/** 설정의 "알림". 권한은 켜기 버튼을 누를 때만 묻는다. */
export function Reminders({
  canBuy,
  authed,
  checkAccount,
}: {
  /** 학기권을 살 수 있는지 */
  canBuy: boolean;
  authed: Authed;
  checkAccount: () => Promise<void>;
}) {
  const [state, setState] = useState<State | 'loading' | 'soon' | 'failed'>('loading');
  const [on, setOn] = useState(false);
  const [support, setSupport] = useState(pushSupport);
  const [status, setStatus] = useState('');
  const { busy, error, setError, run } = useAction();
  const area = useRef<HTMLDivElement>(null);
  // 빠르게 여러 번 눌러도 마지막에 고른 값까지 저장한다.
  const wanted = useRef<Offset[] | null>(null);

  const sameAccount = <T,>(task: () => Promise<T>) =>
    authed(async () => {
      await checkAccount();
      return task();
    });

  async function load() {
    const next = await sameAccount(() => api<State>('GET', '/api/reminders'));
    setOn(pushSupport() === 'ready' && (await isDeviceOn(next)));
    setState(next);
  }

  function start() {
    setState('loading');
    setError('');
    load().catch((failure) => {
      if (failure instanceof ApiFailure && failure.code === 'push_unavailable') return setState('soon');
      setState('failed');
      setError(messageOf(failure));
    });
  }
  useEffect(start, []);

  const enable = (publicKey: string) =>
    run(async () => {
      setStatus('');
      // 사파리는 누른 직후에만 권한을 물을 수 있어서 가장 먼저 부른다.
      const permission = await Notification.requestPermission();
      setSupport(pushSupport());
      if (permission === 'denied') {
        // 누른 버튼이 사라지므로 바뀐 안내로 초점을 옮긴다.
        area.current?.focus();
        return;
      }
      if (permission !== 'granted') {
        throw new ApiFailure(0, 'dismissed', '알림을 허용해야 켤 수 있어요. 다시 누르고 “허용”을 골라 주세요.');
      }
      const tested = await turnOn(publicKey, sameAccount);
      setStatus(
        tested
          ? '확인용 알림을 보냈어요. 왔는지 봐 주세요.'
          : '알림을 켰지만 확인용 알림을 보내지 못했어요. 껐다가 다시 켜 주세요.',
      );
      await load();
    });

  const disable = () =>
    run(async () => {
      setStatus('');
      await sameAccount(() =>
        confirmed('꺼졌는지 확인하지 못했어요. 끄기를 다시 눌러 주세요.', () => api('DELETE', '/api/reminders/subscription')),
      );
      await forgetDevice();
      setOn(false);
      setStatus('이 기기의 알림을 껐어요.');
      await load();
    });

  async function choose(offsets: Offset[], current: State) {
    const saving = wanted.current !== null;
    wanted.current = offsets;
    setState({ ...current, offsets });
    if (saving) return;
    setError('');
    let saved = current;
    try {
      for (let next = wanted.current; next; next = wanted.current) {
        const body = { offsets: next };
        saved = await sameAccount(() =>
          confirmed('저장됐는지 확인하지 못했어요. 다시 골라 주세요.', () => api<State>('PUT', '/api/reminders', body)),
        );
        if (wanted.current === next) break;
      }
    } catch (failure) {
      setError(messageOf(failure));
      // 화면을 연 뒤에 학기권이 끝났을 수도 있다.
      saved = await api<State>('GET', '/api/reminders').catch(() => saved);
    } finally {
      wanted.current = null;
    }
    setState(saved);
  }

  function content() {
    if (state === 'loading') return <p className="hint">불러오는 중이에요.</p>;
    if (state === 'soon') return <p>준비 중이에요.</p>;
    if (state === 'failed') return <Button onClick={start}>다시 시도</Button>;
    return device(state);
  }

  function device(current: State) {
    const { publicKey, until } = current;
    const others = othersOn(current) && <p className="hint">다른 기기에서는 켜져 있어요.</p>;
    if (support === 'ios') {
      return (
        <>
          <p>아이폰과 아이패드에서는 홈 화면에 추가해야 알림을 받을 수 있어요.</p>
          <ol className="steps">
            <li>브라우저의 공유 버튼을 눌러요.</li>
            <li>“홈 화면에 추가”를 눌러요.</li>
            <li>홈 화면에 생긴 아이콘으로 열어 로그인하고, 설정에서 알림을 켜요.</li>
          </ol>
          <p className="hint">추가하기 어려우면 {CALENDAR_HINT}</p>
          {others}
        </>
      );
    }
    if (support !== 'ready') {
      return (
        <>
          <p>
            {support === 'denied'
              ? '이 브라우저에서 알림이 막혀 있어요. 브라우저 설정에서 이 사이트의 알림을 허용한 뒤 화면을 새로고침해 주세요.'
              : '이 브라우저는 알림을 지원하지 않아요. 다른 브라우저로 열어 주세요.'}
          </p>
          <p>{CALENDAR_HINT}</p>
          {others}
        </>
      );
    }
    return on ? (
      <>
        <p>
          <strong>이 기기의 알림이 켜져 있어요.</strong> 2주에 한 번은 앱을 열어 주세요. 오래 열지 않으면 {formatDate(kstNow(until).date)}에 로그인이 끝나고 알림도 멈춰요. 로그인한 지 180일이 되면 다시 로그인하고 알림을 켜야 해요.
        </p>
        <Button busy={busy} onClick={disable}>
          {busy ? '끄는 중' : '알림 끄기'}
        </Button>
      </>
    ) : (
      <>
        <p>시험과 과제 마감 전에 이 기기로 알려 드려요.</p>
        <Button look="primary" busy={busy} onClick={() => enable(publicKey)}>
          {busy ? '켜는 중' : '알림 켜기'}
        </Button>
        {others}
      </>
    );
  }

  function choices(current: State) {
    const options = current.multiple ? OFFSETS : [FREE_OFFSET];
    return (
      <fieldset className="offsets">
        <legend>언제 알려 드릴까요?</legend>
        {options.map((offset) => (
          <label key={offset} className="check">
            <input
              type="checkbox"
              checked={current.offsets.includes(offset)}
              onChange={(event) => {
                const { checked } = event.target;
                void choose(
                  OFFSETS.filter((each) => (each === offset ? checked : current.offsets.includes(each))),
                  current,
                );
              }}
            />
            {OFFSET_LABELS[offset]}
          </label>
        ))}
        {current.offsets.length === 0 && <p>고른 때가 없어서 마감 알림이 오지 않아요.</p>}
        <p className="hint">
          시각이 없는 일정은 그날 오전 9시를 마감으로 보고 알려요.
          {current.multiple
            ? ' 이때 3시간 전 알림은 없어요.'
            : ` 7일, 3일, 3시간 전 알림은 학기권 기능이에요. ${canBuy ? '설정의 “학기권”에서 볼 수 있어요.' : '준비 중이에요.'}`}
        </p>
      </fieldset>
    );
  }

  return (
    <div ref={area} tabIndex={-1} className="feed">
      {content()}
      <p role="status" className="feed-status">
        {status}
      </p>
      <ErrorText>{error}</ErrorText>
      {typeof state === 'object' && (support === 'ready' || state.devices > 0) && choices(state)}
      <p>알림이 늦거나 오지 않을 수 있어요. 제출은 직접 확인해 주세요.</p>
    </div>
  );
}
