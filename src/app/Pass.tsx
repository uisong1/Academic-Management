import { useEffect, useRef, useState } from 'react';
import { kstNow } from '../../shared/kst';
import { PASS_DAYS, PASS_PRICE, REFUND_DAYS, type Me } from '../../shared/types';
import type { Paying } from './payment';
import { Button, ErrorText, useAction, useInline } from './ui';

/** 학기권 제목의 id. 결제하고 돌아오면 여기에 초점을 둔다. */
export const PASS_TITLE = 'pass-title';

export interface PassActions {
  /** 결제 화면으로 떠난다. 실패하면 던진다. */
  onBuy: () => Promise<void>;
  /** 결제를 다시 확인한다. 이용권이 켜졌으면 true */
  onCheck: () => Promise<boolean>;
  onRefund: (id: string) => Promise<void>;
}

const price = `${PASS_PRICE.toLocaleString('ko-KR')}원`;
const longDate = (ms: number) => {
  const [year, month, day] = kstNow(ms).date.split('-').map(Number);
  return `${year}년 ${month}월 ${day}일`;
};
const longTime = (ms: number) => `${longDate(ms)} ${kstNow(ms).time}`;

const Features = () => (
  <p>공지와 캘린더 파일을 횟수 제한 없이 가져오고, 캘린더 구독과 7일, 3일, 3시간 전 알림을 쓸 수 있어요.</p>
);
const TestOnly = () => (
  <p>
    <strong>시험 결제예요. 돈이 나가지 않아요.</strong>
  </p>
);

/** 설정의 "학기권" */
export function Pass({
  pass,
  billing,
  paying,
  contactEmail,
  onBuy,
  onCheck,
  onRefund,
}: PassActions & {
  /** 아직 모르면 undefined */
  pass: Me['pass'] | undefined;
  billing: Me['billing'] | undefined;
  paying: Paying;
  contactEmail: string;
}) {
  const { mode, area, open, close } = useInline<'refund'>();
  const { busy, error, setError, run } = useAction();
  const [status, setStatus] = useState('');

  // 기다리는 동안 초점이 있던 자리가 사라지지 않으므로 바뀐 것만 읽어 준다.
  const waited = useRef(paying !== null);
  useEffect(() => {
    if (paying) waited.current = true;
    else if (waited.current && pass) {
      waited.current = false;
      setStatus('결제를 확인했어요. 학기권이 켜졌어요.');
    }
  }, [paying, pass]);

  // 환불하면 누른 버튼이 사라지므로 초점을 제목에 둔다. 다음 버튼은 결제하기라서 거기로 옮기면 안 된다.
  // useInline이 초점을 돌려준 뒤에 옮겨야 해서 그 아래에 둔다.
  const refunded = useRef(false);
  useEffect(() => {
    if (!refunded.current || mode) return;
    refunded.current = false;
    document.getElementById(PASS_TITLE)?.focus();
  });

  if (paying === 'checking' && !pass) {
    return (
      <div className="feed">
        <p role="status">결제를 확인하고 있어요. 1분쯤 걸릴 수 있어요.</p>
        <TestOnly />
      </div>
    );
  }
  if (pass === undefined || !billing) return <p className="hint">불러오는 중이에요.</p>;

  const { available, purchase } = billing;

  const check = () =>
    run(async () => {
      setStatus('');
      if (!(await onCheck())) setStatus('아직 결제가 확인되지 않았어요. 잠시 뒤에 다시 눌러 주세요.');
    });

  const refund = (id: string) =>
    run(async () => {
      setStatus('');
      await onRefund(id);
      setStatus('환불했어요. 학기권은 바로 꺼졌고, 적어 둔 일정은 그대로 있어요.');
      refunded.current = true;
      close();
    });

  function refundPart({ id, status: state, refundUntil }: NonNullable<Me['billing']['purchase']>) {
    if (mode === 'refund') {
      return (
        <div role="group" aria-label="환불 확인">
          <p>{price}을 모두 돌려드려요. 학기권은 바로 꺼지고, 적어 둔 일정은 그대로 남아요.</p>
          <div className="actions">
            <Button look="danger" busy={busy} onClick={() => refund(id)}>
              {busy ? '환불하는 중' : '환불하고 끄기'}
            </Button>
            <Button
              autoFocus
              onClick={() => {
                if (busy) return;
                close();
                setError('');
              }}
            >
              그대로 쓰기
            </Button>
          </div>
        </div>
      );
    }
    if (state === 'refunding') {
      return (
        <>
          <p>환불이 끝났는지 아직 확인하지 못했어요. 다시 눌러도 두 번 환불되지 않아요.</p>
          <Button busy={busy} onClick={() => refund(id)}>
            {busy ? '확인하는 중' : '환불 다시 확인하기'}
          </Button>
        </>
      );
    }
    if (Date.now() < refundUntil) {
      return (
        <>
          <p>{longTime(refundUntil)}까지 전액 환불할 수 있어요. 이미 썼어도 돼요.</p>
          <Button data-opens="refund" onClick={() => open('refund')}>
            환불하기
          </Button>
        </>
      );
    }
    return (
      <p>
        여기서 환불할 수 있는 {REFUND_DAYS}일이 지났어요.{' '}
        {contactEmail ? (
          <>
            환불 문의는 <a href={`mailto:${contactEmail}`}>{contactEmail}</a>로 보내 주세요.
          </>
        ) : (
          '문의 방법을 준비하고 있어요.'
        )}
      </p>
    );
  }

  function content() {
    if (pass) {
      return (
        <>
          <p>
            <strong>{longDate(pass.endsAt)}까지 쓸 수 있어요.</strong> 자동으로 다시 결제되지 않아요.
          </p>
          {purchase && purchase.status !== 'refunded' && (
            <>
              <TestOnly />
              {refundPart(purchase)}
            </>
          )}
        </>
      );
    }
    if (paying === 'late') {
      return (
        <>
          <p>아직 결제를 확인하지 못했어요. 결제했다면 조금 뒤에 저절로 켜져요. 또 결제하지 마세요.</p>
          <TestOnly />
          <Button busy={busy} onClick={check}>
            {busy ? '확인하는 중' : '다시 확인하기'}
          </Button>
        </>
      );
    }
    const before = purchase?.status === 'refunded' ? !status && <p>환불한 학기권이에요.</p> : purchase && <p>학기권이 끝났어요.</p>;
    if (!available) {
      return (
        <>
          {before}
          <p>준비 중이에요.</p>
          <Features />
          <p>
            {PASS_DAYS}일에 {price}이고, 자동으로 다시 결제되지 않아요.
          </p>
        </>
      );
    }
    return (
      <>
        {before}
        <p>
          <strong>
            {PASS_DAYS}일 {price}
          </strong>
        </p>
        <Features />
        <ul className="steps">
          <li>한 번만 결제해요. 자동으로 다시 결제되지 않아요.</li>
          <li>결제한 때부터 {REFUND_DAYS}일 안에는 썼어도 전액 환불해요.</li>
        </ul>
        <TestOnly />
        <Button
          look="primary"
          busy={busy}
          onClick={() => {
            setStatus('');
            void run(onBuy);
          }}
        >
          {busy ? '결제 화면을 여는 중' : '시험 결제하기'}
        </Button>
      </>
    );
  }

  return (
    <div ref={area} className="feed">
      <p role="status" className="feed-status">
        {status}
      </p>
      {content()}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
