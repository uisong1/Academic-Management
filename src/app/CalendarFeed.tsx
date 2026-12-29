import { useEffect, useRef, useState } from 'react';
import { kstNow, formatDate } from '../../shared/kst';
import type { Me } from '../../shared/types';
import { Button, ErrorText, Field, useAction, useInline } from './ui';

export interface FeedActions {
  /** 새 주소를 만들어 돌려준다. 실패하면 던진다. */
  onCreate: () => Promise<string>;
  onRemove: () => Promise<void>;
}

/** 설정의 "캘린더 구독". 주소는 만든 직후에만 보이고, 닫으면 다시 볼 수 없다. */
export function CalendarFeed({
  pass,
  feed,
  onCreate,
  onRemove,
}: FeedActions & {
  /** 아직 모르면 undefined */
  pass: Me['pass'] | undefined;
  feed: Me['feed'] | undefined;
}) {
  const { mode, area, open, close } = useInline<'rotate' | 'off'>();
  const { busy, error, setError, run } = useAction();
  const [url, setUrl] = useState('');
  const [status, setStatus] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef(false);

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
      setUrl(await onCreate());
      close();
    });

  const off = () =>
    run(async () => {
      await onRemove();
      setUrl('');
      setStatus('구독을 껐어요.');
      close();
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

  if (pass === undefined) return <p className="hint">불러오는 중이에요.</p>;
  if (!pass) return <p>학기권 기능이에요. 준비 중이에요.</p>;

  const on = !!url || !!feed;
  return (
    <div ref={area} className="feed">
      <p>휴대폰이나 PC 캘린더에 주소를 한 번 넣으면, 바꾼 일정도 따라가요.</p>
      <p className="hint">
        주소를 아는 사람은 누구나 일정을 볼 수 있어요. 남에게 보내지 마세요. 캘린더 앱이 새로 읽는 데 하루쯤 걸릴 수 있어요.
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
      <p role="status" className="feed-status">
        {status}
      </p>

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
      ) : on ? (
        <div className="actions">
          <Button data-opens="rotate" onClick={() => open('rotate')}>
            새로 만들기
          </Button>
          <Button look="text" data-opens="off" onClick={() => open('off')}>
            구독 끄기
          </Button>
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
