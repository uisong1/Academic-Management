import { useId } from 'react';
import type { ReactNode } from 'react';
import { dDay } from '../../shared/agenda';
import { formatDate } from '../../shared/kst';
import type { Course, Kind } from '../../shared/types';
import { isRealDate } from '../../shared/validate';
import { showsField, type OptionalField } from './draft';
import type { RowInput } from './importRows';
import { Field } from './ui';

const MAX_COURSE_BUTTONS = 12;

/** 적어 둔 과목을 눌러서 고른다. */
export function CourseButtons({
  courses,
  value,
  onPick,
}: {
  courses: Course[];
  value: string;
  onPick: (name: string) => void;
}) {
  if (courses.length === 0) return null;
  const often = [...courses].sort((a, b) => b.itemCount - a.itemCount).slice(0, MAX_COURSE_BUTTONS);
  return (
    <div className="course-buttons" role="group" aria-label="적어 둔 과목">
      {often.map(({ id, name }) => (
        <button key={id} type="button" aria-pressed={value === name} onClick={() => onPick(name)}>
          {name}
        </button>
      ))}
    </div>
  );
}

/** 일정 하나의 칸들. 직접 추가하는 창과 붙여넣기 확인 화면이 함께 쓴다. */
export function ItemFields({
  value,
  original,
  today,
  course,
  prefix = '',
  onChange,
}: {
  value: RowInput;
  /** 처음 값. 적혀 있던 칸은 종류와 달라도 보여 준다. */
  original?: Partial<Record<OptionalField, string>>;
  today: string;
  /** 과목 칸 */
  course: ReactNode;
  /** 한 화면에 여러 번 쓸 때 칸 이름이 겹치지 않게 앞에 붙인다. */
  prefix?: string;
  onChange: (change: Partial<RowInput>) => void;
}) {
  const scopeId = useId();
  const shows = (name: OptionalField) => showsField(name, value.kind, original);
  return (
    <>
      <fieldset className="kinds">
        <legend>종류</legend>
        {(['exam', 'assignment'] as Kind[]).map((kind) => (
          <label key={kind} className={kind}>
            <input
              type="radio"
              name={`${prefix}kind`}
              value={kind}
              checked={value.kind === kind}
              onChange={() => onChange({ kind })}
            />
            {kind === 'exam' ? '시험' : '과제'}
          </label>
        ))}
      </fieldset>
      <Field
        label="제목"
        name={`${prefix}title`}
        maxLength={100}
        autoComplete="off"
        placeholder={value.kind === 'assignment' ? '예: 과제 2' : '예: 중간고사'}
        value={value.title}
        onChange={(event) => onChange({ title: event.target.value })}
      />
      {course}
      <div className="pair">
        <Field
          label={value.kind === 'assignment' ? '마감 날짜' : '날짜'}
          name={`${prefix}dueDate`}
          type="date"
          min="2020-01-01"
          max="2100-12-31"
          hint={isRealDate(value.dueDate) ? `${formatDate(value.dueDate)} ${dDay(value.dueDate, today)}` : undefined}
          value={value.dueDate}
          onChange={(event) => onChange({ dueDate: event.target.value })}
        />
        <Field
          label="시각"
          name={`${prefix}dueTime`}
          type="time"
          hint={value.dueTime ? undefined : '몰라도 괜찮아요.'}
          value={value.dueTime ?? ''}
          onChange={(event) => onChange({ dueTime: event.target.value || null })}
        />
      </div>
      {shows('place') && (
        <Field
          label="장소 (선택)"
          name={`${prefix}place`}
          maxLength={100}
          autoComplete="off"
          value={value.place}
          onChange={(event) => onChange({ place: event.target.value })}
        />
      )}
      {shows('scope') && (
        <div className="field">
          <label htmlFor={scopeId}>범위 (선택)</label>
          <textarea
            id={scopeId}
            name={`${prefix}scope`}
            rows={2}
            maxLength={500}
            value={value.scope}
            onChange={(event) => onChange({ scope: event.target.value })}
          />
        </div>
      )}
      {shows('submitMethod') && (
        <Field
          label="제출 방법 (선택)"
          name={`${prefix}submitMethod`}
          maxLength={200}
          autoComplete="off"
          value={value.submitMethod}
          onChange={(event) => onChange({ submitMethod: event.target.value })}
        />
      )}
    </>
  );
}
