import { useState } from 'react';
import type { SubmitEvent } from 'react';
import type { Course, Me } from '../../shared/types';
import { validateCourseName } from '../../shared/validate';
import { api } from './api';
import { deriveAuthKey } from './authKey';
import { CalendarFeed, type FeedActions } from './CalendarFeed';
import { PASS_TITLE, Pass, type PassActions } from './Pass';
import type { Paying } from './payment';
import { forgetDevice } from './push';
import { Reminders } from './Reminders';
import { Button, ErrorText, Field, Modal, PasswordField, useAction, useInline } from './ui';

/** 로그인이 끊겼으면 다시 로그인한 뒤 이어서 실행한다. */
export type Authed = <T>(run: () => Promise<T>) => Promise<T>;

interface CourseActions {
  /** 실패하면 던진다. */
  onRename: (course: Course, name: string) => Promise<void>;
  onDelete: (course: Course) => Promise<void>;
}

function CourseRow({ course, onRename, onDelete }: CourseActions & { course: Course }) {
  const { mode, area, open, close } = useInline<'rename' | 'delete'>();
  const [name, setName] = useState(course.name);
  const { busy, error, setError, run } = useAction();

  const back = () => {
    if (busy) return;
    close();
    setError('');
  };

  function rename(event: SubmitEvent) {
    event.preventDefault();
    const checked = validateCourseName({ name });
    if (!checked.ok) return setError(checked.message);
    if (checked.name === course.name) return back();
    void run(async () => {
      await onRename(course, checked.name);
      close();
    });
  }

  const remove = () =>
    run(async () => {
      const dialog = area.current?.closest('dialog');
      await onDelete(course);
      // 이 줄이 사라지므로 초점을 창 제목에 둔다.
      dialog?.querySelector('h2')?.focus();
    });

  return (
    <li>
      <div ref={area}>
        {mode === 'rename' ? (
          <form onSubmit={rename} noValidate>
            <Field
              label="과목 이름"
              maxLength={60}
              autoComplete="off"
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <div className="actions">
              <button type="submit" className="button primary" aria-disabled={busy || undefined}>
                {busy ? '바꾸는 중' : '바꾸기'}
              </button>
              <Button onClick={back}>취소</Button>
            </div>
          </form>
        ) : mode === 'delete' ? (
          <div role="group" aria-label="과목 삭제 확인">
            <p>{course.name} 과목을 지울까요?</p>
            <div className="actions">
              <Button look="danger" busy={busy} onClick={remove}>
                {busy ? '지우는 중' : '지우기'}
              </Button>
              <Button autoFocus onClick={back}>
                그대로 두기
              </Button>
            </div>
          </div>
        ) : (
          <div className="course">
            <p>
              {course.name} <span className="hint">일정 {course.itemCount}개</span>
            </p>
            <Button
              look="text"
              data-opens="rename"
              aria-label={`${course.name} 이름 바꾸기`}
              onClick={() => {
                setName(course.name);
                open('rename');
              }}
            >
              이름 바꾸기
            </Button>
            {course.itemCount === 0 && (
              <Button look="text" data-opens="delete" aria-label={`${course.name} 삭제`} onClick={() => open('delete')}>
                삭제
              </Button>
            )}
          </div>
        )}
      </div>
      <ErrorText>{error}</ErrorText>
    </li>
  );
}

function DeleteAccount({
  email,
  authed,
  locked,
  refundable,
  onDeleted,
}: {
  email: string;
  authed: Authed;
  /** 다른 요청을 처리하는 동안에는 탈퇴할 수 없다. */
  locked: boolean;
  /** 아직 환불할 수 있는 결제가 있는지 */
  refundable: boolean;
  onDeleted: () => void;
}) {
  const { mode, area, open, close } = useInline<'delete'>();
  const [password, setPassword] = useState('');
  const { busy, error, setError, run } = useAction();

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (locked) return;
    if (!password) return setError('비밀번호를 넣어 주세요.');
    void run(async () => {
      const authKey = await deriveAuthKey(email, password);
      await authed(() => api('POST', '/api/account/delete', { authKey }));
      await forgetDevice();
      onDeleted();
    });
  }

  if (!mode) {
    return (
      <div ref={area}>
        <Button look="text" data-opens="delete" busy={locked} onClick={() => !locked && open('delete')}>
          탈퇴하기
        </Button>
      </div>
    );
  }
  return (
    <form onSubmit={submit} noValidate>
      <p>계정과 모든 일정, 과목을 지워요. 되돌릴 수 없어요.</p>
      {refundable && <p>탈퇴하면 학기권도 없어지고 여기서 환불할 수 없어요. 환불하려면 먼저 위의 학기권에서 해 주세요.</p>}
      <PasswordField
        label="비밀번호 확인"
        autoComplete="current-password"
        autoFocus
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      <ErrorText>{error}</ErrorText>
      <div className="actions">
        <button type="submit" className="button danger" aria-disabled={busy || locked || undefined}>
          {busy ? '지우는 중' : '모두 지우고 탈퇴'}
        </button>
        <Button
          onClick={() => {
            if (busy) return;
            close();
            setPassword('');
            setError('');
          }}
        >
          취소
        </Button>
      </div>
    </form>
  );
}

export function Settings({
  email,
  courses,
  loadFailed,
  hasItems,
  authed,
  checkAccount,
  onRename,
  onDelete,
  me,
  paying,
  contactEmail,
  onBuy,
  onCheck,
  onRefund,
  onCreate,
  onRemove,
  onSignedOut,
  onClose,
}: CourseActions &
  FeedActions &
  PassActions & {
    email: string;
    /** 아직 받지 못했으면 null */
    me: Me | null;
    /** 결제하고 돌아와서 확인하는 중인지 */
    paying: Paying;
    contactEmail: string;
    /** 아직 받지 못했으면 null */
    courses: Course[] | null;
    loadFailed: boolean;
    /** 아직 모르면 undefined */
    hasItems: boolean | undefined;
    authed: Authed;
    /** 다른 계정으로 바뀌었으면 던진다. */
    checkAccount: () => Promise<void>;
    onSignedOut: (notice?: string) => void;
    onClose: () => void;
  }) {
  const canBuy = !!me?.billing.available;
  const purchase = me?.billing.purchase;
  const file = useAction();
  const logout = useAction();
  // 결제하고 돌아왔으면 학기권부터 보인다.
  const [focus] = useState(paying ? `#${PASS_TITLE}` : 'h2');
  const [feedBusy, setFeedBusy] = useState(false);

  // 휴대폰이 캘린더로 바로 열 수 있게 주소를 그대로 연다. 그 전에 로그인부터 확인한다.
  const download = () =>
    file.run(async () => {
      await authed(checkAccount);
      const link = document.createElement('a');
      link.href = '/api/calendar.ics';
      link.download = 'schedule.ics';
      link.click();
    });

  return (
    <Modal title="설정" focus={focus} locked={feedBusy} onClose={onClose}>
      <div className="modal-body settings">
        <section>
          <h3>과목</h3>
          {!courses ? (
            <p>{loadFailed ? '과목을 불러오지 못했어요. 창을 닫고 다시 시도해 주세요.' : '과목을 불러오는 중이에요.'}</p>
          ) : courses.length === 0 ? (
            <p>일정을 추가하면 과목이 여기에 생겨요.</p>
          ) : (
            <>
              <p className="hint">일정이 없는 과목만 지울 수 있어요.</p>
              <ul className="courses">
                {courses.map((course) => (
                  <CourseRow key={course.id} course={course} onRename={onRename} onDelete={onDelete} />
                ))}
              </ul>
            </>
          )}
        </section>
        <section>
          <h3 id={PASS_TITLE} tabIndex={-1}>
            학기권
          </h3>
          <Pass
            pass={me?.pass}
            billing={me?.billing}
            paying={paying}
            contactEmail={contactEmail}
            onBuy={onBuy}
            onCheck={onCheck}
            onRefund={onRefund}
          />
        </section>
        <section>
          <h3>알림</h3>
          {/* 학기권을 켜거나 끄면 고를 수 있는 때가 바뀌므로 새로 읽는다. */}
          <Reminders key={me?.pass ? 'pass' : 'free'} canBuy={canBuy} authed={authed} checkAccount={checkAccount} />
        </section>
        <section>
          <h3>캘린더 파일</h3>
          <p>지금 있는 일정을 휴대폰이나 PC 캘린더에 넣을 수 있어요. 나중에 바꾼 내용은 따라가지 않아요.</p>
          <Button busy={file.busy || hasItems === false} onClick={() => hasItems !== false && download()}>
            .ics 파일 받기
          </Button>
          {hasItems === false && <p className="hint">아직 받을 일정이 없어요.</p>}
          <ErrorText>{file.error}</ErrorText>
        </section>
        <section>
          <h3>캘린더 구독</h3>
          <CalendarFeed pass={me?.pass} canBuy={canBuy} feed={me?.feed} onCreate={onCreate} onRemove={onRemove} onBusy={setFeedBusy} />
        </section>
        <section>
          <h3>계정</h3>
          <p className="email">{email}</p>
          <Button
            busy={logout.busy || feedBusy}
            onClick={() =>
              // 처리 중에 계정이 바뀌면 새로 만든 구독 주소를 잃는다.
              !feedBusy &&
              logout.run(async () => {
                await api('POST', '/api/auth/logout');
                await forgetDevice();
                onSignedOut();
              })
            }
          >
            로그아웃
          </Button>
          <ErrorText>{logout.error}</ErrorText>
          <DeleteAccount
            email={email}
            authed={authed}
            locked={feedBusy}
            refundable={!!purchase && (purchase.status === 'refunding' || (purchase.status === 'paid' && Date.now() < purchase.refundUntil))}
            onDeleted={() => onSignedOut('탈퇴했어요. 저장한 일정도 모두 지웠어요.')}
          />
        </section>
      </div>
    </Modal>
  );
}
