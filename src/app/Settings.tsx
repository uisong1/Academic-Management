import { useState } from 'react';
import type { SubmitEvent } from 'react';
import type { Course } from '../../shared/types';
import { validateCourseName } from '../../shared/validate';
import { api } from './api';
import { deriveAuthKey } from './authKey';
import { Button, ErrorText, Field, Modal, PasswordField, useAction } from './ui';

/** 로그인이 끊겼으면 다시 로그인한 뒤 이어서 실행한다. */
export type Authed = <T>(run: () => Promise<T>) => Promise<T>;

function CourseRow({ course, authed, onChanged }: { course: Course; authed: Authed; onChanged: () => Promise<void> }) {
  const [mode, setMode] = useState<'view' | 'rename' | 'delete'>('view');
  const [name, setName] = useState(course.name);
  const { busy, error, setError, run } = useAction();

  const path = `/api/courses/${course.id}`;
  const back = () => {
    if (busy) return;
    setMode('view');
    setError('');
  };

  function rename(event: SubmitEvent) {
    event.preventDefault();
    const checked = validateCourseName({ name });
    if (!checked.ok) return setError(checked.message);
    if (checked.name === course.name) return back();
    void run(async () => {
      await authed(() => api('PATCH', path, { name: checked.name }));
      setMode('view');
      await onChanged();
    });
  }

  const remove = () =>
    run(async () => {
      await authed(() => api('DELETE', path));
      await onChanged();
    });

  return (
    <li>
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
            aria-label={`${course.name} 이름 바꾸기`}
            onClick={() => {
              setName(course.name);
              setMode('rename');
            }}
          >
            이름 바꾸기
          </Button>
          {course.itemCount === 0 && (
            <Button look="text" aria-label={`${course.name} 삭제`} onClick={() => setMode('delete')}>
              삭제
            </Button>
          )}
        </div>
      )}
      <ErrorText>{error}</ErrorText>
    </li>
  );
}

function DeleteAccount({ email, authed, onDeleted }: { email: string; authed: Authed; onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const { busy, error, setError, run } = useAction();

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!password) return setError('비밀번호를 넣어 주세요.');
    void run(async () => {
      const authKey = await deriveAuthKey(email, password);
      await authed(() => api('POST', '/api/account/delete', { authKey }));
      onDeleted();
    });
  }

  if (!open) {
    return (
      <Button look="text" onClick={() => setOpen(true)}>
        탈퇴하기
      </Button>
    );
  }
  return (
    <form onSubmit={submit} noValidate>
      <p>계정과 모든 일정, 과목을 지워요. 되돌릴 수 없어요.</p>
      <PasswordField
        label="비밀번호 확인"
        autoComplete="current-password"
        autoFocus
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      <ErrorText>{error}</ErrorText>
      <div className="actions">
        <button type="submit" className="button danger" aria-disabled={busy || undefined}>
          {busy ? '지우는 중' : '모두 지우고 탈퇴'}
        </button>
        <Button
          onClick={() => {
            if (busy) return;
            setOpen(false);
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
  hasItems,
  authed,
  reload,
  onSignedOut,
  onClose,
}: {
  email: string;
  courses: Course[];
  hasItems: boolean;
  authed: Authed;
  reload: () => Promise<void>;
  onSignedOut: (notice?: string) => void;
  onClose: () => void;
}) {
  const file = useAction();
  const logout = useAction();

  // 휴대폰이 캘린더로 바로 열 수 있게 주소를 그대로 연다. 그 전에 로그인부터 확인한다.
  const download = () =>
    file.run(async () => {
      await authed(() => api('GET', '/api/me'));
      const link = document.createElement('a');
      link.href = '/api/calendar.ics';
      link.download = 'schedule.ics';
      link.click();
    });

  return (
    <Modal title="설정" onClose={onClose}>
      <div className="modal-body settings">
        <section>
          <h3>과목</h3>
          {courses.length === 0 ? (
            <p>일정을 추가하면 과목이 여기에 생겨요.</p>
          ) : (
            <>
              <p className="hint">일정이 없는 과목만 지울 수 있어요.</p>
              <ul className="courses">
                {courses.map((course) => (
                  <CourseRow key={course.id} course={course} authed={authed} onChanged={reload} />
                ))}
              </ul>
            </>
          )}
        </section>
        <section>
          <h3>캘린더 파일</h3>
          <p>지금 있는 일정을 휴대폰이나 PC 캘린더에 넣을 수 있어요. 나중에 바꾼 내용은 따라가지 않아요.</p>
          <Button busy={file.busy || !hasItems} onClick={() => hasItems && download()}>
            .ics 파일 받기
          </Button>
          {!hasItems && <p className="hint">아직 받을 일정이 없어요.</p>}
          <ErrorText>{file.error}</ErrorText>
        </section>
        <section>
          <h3>계정</h3>
          <p className="email">{email}</p>
          <Button
            busy={logout.busy}
            onClick={() =>
              logout.run(async () => {
                await api('POST', '/api/auth/logout');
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
            onDeleted={() => onSignedOut('탈퇴했어요. 저장한 일정도 모두 지웠어요.')}
          />
        </section>
      </div>
    </Modal>
  );
}
