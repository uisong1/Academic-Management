import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { kstNow, formatDate } from '../../shared/kst';
import type { Me } from '../../shared/types';
import { ApiFailure } from './api';
import { Button, ErrorText, Field, useAction, useInline } from './ui';

/** 만들기 요청이 처리됐는지 알 수 없을 때 onCreate가 던지는 ApiFailure의 code */
export const FEED_UNSURE = 'feed_unsure';

export interface FeedActions {
  /** 새 주소를 만들어 돌려준다. 실패하면 던진다. */
  onCreate: () => Promise<string>;
  onRemove: () => Promise<void>;
}

/** 설정의 "캘린더 구독". 주소는 만든 직후에만 보이고, 닫으면 다시 볼 수 없다. */
export function CalendarFeed({
  pass,
  canBuy,
  feed,
  onCreate,
  onRemove,
  onBusy,
}: FeedActions & {
  /** 처리 중인지 알린다. 그동안 창을 닫으면 새 주소를 잃는다. */
  onBusy: (busy: boolean) => void;
  /** 아직 모르면 undefined */
  pass: Me['pass'] | undefined;
  /** 학기권을 살 수 있는지 */
  canBuy: boolean;
  feed: Me['feed'] | undefined;
}) {
  const { mode, area, open, close } = useInline<'rotate' | 'off'>();
  const { busy, error, setError, run } = useAction();
  const [url, setUrl] = useState('');
  const [status, setStatus] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef(false);

  // 화면에 그리기 전에 알려야 누르자마자 닫는 틈이 없다.
  useLayoutEffect(() => onBusy(busy), [busy]);

  // 새 주소는 그 칸으로, 닫은 뒤에는 남은 첫 버튼으로 초점을 옮긴다.
  useEffect(() => {
    if (url) box.current?.querySelector('input')?.focus();
    else if (shown.current) area.current?.querySelector('button')?.focus();
    shown.current = !!url;
  }, [url]);

  const back = () => {
    if (busy) return;
    close();
    setError('');
  };

  const create = () =>
    run(async () => {
      setStatus('');
      try {
        setUrl(await onCreate());
      } catch (failure) {
        if (mode !== 'rotate' || !(failure instanceof ApiFailure) || failure.code !== FEED_UNSURE) throw failure;
        // 보이던 주소는 이미 막혔을 수 있어 지운다.
        setUrl('');
        close();
        throw new ApiFailure(
          failure.status,
          failure.code,
          '구독 주소가 바뀌었을 수 있어요. 새로 만들기를 눌러 다시 만들어 주세요.',
        );
      }
      close();
    });

  const off = () =>
    run(async () => {
      // 학기권이 없으면 끈 뒤에 남는 버튼이 없어, 창 제목에 초점을 둔다.
      const dialog = area.current?.closest('dialog');
      await onRemove();
      setUrl('');
      setStatus('구독을 껐어요.');
      close();
      if (!pass) dialog?.querySelector('h2')?.focus();
    });

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setStatus('주소를 복사했어요.');
    } catch {
      box.current?.querySelector('input')?.select();
      setStatus('복사하지 못했어요. 주소를 길게 눌러 직접 복사해 주세요.');
    }
  }

  const offConfirm = (
    <div role="group" aria-label="구독 끄기 확인">
      <p>구독을 끄면 이 주소로는 더 이상 일정을 읽을 수 없어요.</p>
      <div className="actions">
        <Button look="danger" busy={busy} onClick={off}>
          {busy ? '끄는 중' : '끄기'}
        </Button>
        <Button autoFocus onClick={back}>
          그대로 두기
        </Button>
      </div>
    </div>
  );
  const offButton = (
    <Button look="text" data-opens="off" onClick={() => open('off')}>
      구독 끄기
    </Button>
  );
  const statusLine = (
    <p role="status" className="feed-status">
      {status}
    </p>
  );

  if (pass === undefined) return <p className="hint">불러오는 중이에요.</p>;
  if (!pass) {
    const soon = <p>학기권 기능이에요. {canBuy ? '설정의 “학기권”에서 볼 수 있어요.' : '준비 중이에요.'}</p>;
    if (!feed && !status) return soon;
    // 학기권이 끝나도 남아 있는 주소는 여기서 끌 수 있다.
    return (
      <div ref={area} className="feed">
        {feed ? <p>학기권이 끝나서 구독 주소가 멈췄어요.</p> : soon}
        {statusLine}
        {feed && (mode === 'off' ? offConfirm : offButton)}
        <ErrorText>{error}</ErrorText>
      </div>
    );
  }

  const on = !!url || !!feed;
  return (
    <div ref={area} className="feed">
      <p>휴대폰이나 PC 캘린더에 주소를 한 번 넣으면, 바꾼 일정도 따라가요.</p>
      <p className="hint">
        주소를 아는 사람은 누구나 일정을 볼 수 있어요. 남에게 보내지 마세요. 캘린더 앱이 새로 읽는 데 하루쯤 걸릴 수 있어요. 90일 전 일정부터 담겨요.
      </p>

      {url && (
        <div ref={box} className="feed-address">
          <Field
            label="구독 주소"
            readOnly
            value={url}
            onFocus={(event) => event.target.select()}
            hint="이 주소는 지금만 보여요. 닫으면 다시 볼 수 없어요."
          />
          <div className="actions">
            <Button look="primary" onClick={copy}>
              주소 복사
            </Button>
            <a className="button plain" href={url.replace(/^https?:/, 'webcal:')}>
              휴대폰에서 열기
            </a>
            <Button
              look="text"
              onClick={() => {
                setUrl('');
                setStatus('');
              }}
            >
              주소 닫기
            </Button>
          </div>
        </div>
      )}
      {statusLine}

      {!url && feed && (
        <p>
          {formatDate(kstNow(feed.createdAt).date)}에 만든 주소가 켜져 있어요. 주소를 다시 보려면 새로 만들어 주세요.
        </p>
      )}

      {mode === 'rotate' ? (
        <div role="group" aria-label="새로 만들기 확인">
          <p>새 주소를 만들면 예전 주소는 바로 막혀요. 캘린더 앱에는 새 주소를 다시 넣어야 해요.</p>
          <div className="actions">
            <Button look="danger" busy={busy} onClick={create}>
              {busy ? '만드는 중' : '새 주소 만들기'}
            </Button>
            <Button autoFocus onClick={back}>
              그대로 두기
            </Button>
          </div>
        </div>
      ) : mode === 'off' ? (
        offConfirm
      ) : on ? (
        <div className="actions">
          <Button data-opens="rotate" onClick={() => open('rotate')}>
            새로 만들기
          </Button>
          {offButton}
        </div>
      ) : (
        <Button busy={busy} onClick={create}>
          {busy ? '만드는 중' : '구독 주소 만들기'}
        </Button>
      )}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
