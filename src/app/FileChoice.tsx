import { useEffect, useRef, useState } from 'react';
import { ICS_TOO_BIG, MAX_ICS_BYTES, decodeIcs, parseIcs } from '../../shared/icsParse';
import type { FileEvent } from './icsRows';
import { ErrorText } from './ui';

export interface ReadFile {
  events: FileEvent[];
  skipped: string[];
}

/** 서버에는 UID 원문 대신 이 값만 보낸다. */
async function hash(uid: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(uid));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** 캘린더 파일을 골라 이 브라우저 안에서 읽는다. */
export function FileChoice({
  courses,
  disabled,
  onRead,
}: {
  /** 사용자의 과목 이름 */
  courses: string[];
  /** 견줄 일정을 아직 받지 못했다. */
  disabled: boolean;
  onRead: (file: ReadFile) => void;
}) {
  const [error, setError] = useState('');
  const area = useRef<HTMLDivElement>(null);
  // 이유가 아래 고정 줄에 가리지 않게 한다.
  useEffect(() => {
    if (error) area.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);
  // 읽는 사이에 창을 닫았으면 결과를 버린다.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function read(file: File) {
    setError('');
    try {
      if (file.size > MAX_ICS_BYTES) return setError(ICS_TOO_BIG);
      const parsed = parseIcs(decodeIcs(await file.arrayBuffer()), courses);
      if (!parsed.ok) return setError(parsed.message);
      const events = await Promise.all(
        parsed.events.map(async (event) => ({ ...event, sourceKey: event.uid && (await hash(event.uid)) })),
      );
      if (alive.current) onRead({ events, skipped: parsed.skipped });
    } catch {
      setError('파일을 읽지 못했어요. 파일을 다시 골라 주세요.');
    }
  }

  return (
    <div className="file-choice" ref={area}>
      <p id="ics-hint" className="hint">
        캘린더 파일이 있으면 그대로 가져올 수 있어요. 파일은 이 브라우저 안에서만 읽어요.
        {disabled && ' 지금 일정을 불러오는 중이에요. 잠시 뒤에 고를 수 있어요.'}
      </p>
      <input
        id="ics-file"
        type="file"
        accept=".ics,text/calendar"
        className="visually-hidden"
        aria-describedby="ics-hint"
        disabled={disabled}
        onChange={({ target }) => {
          const file = target.files?.[0];
          // 같은 파일을 다시 골라도 알 수 있게 비운다.
          target.value = '';
          if (file) void read(file);
        }}
      />
      <label htmlFor="ics-file" className="button plain" aria-disabled={disabled || undefined}>
        캘린더 파일(.ics) 고르기
      </label>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
