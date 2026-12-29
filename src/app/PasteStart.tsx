import type { Course, Item } from '../../shared/types';
import { FileChoice, type ReadFile } from './FileChoice';
import { CourseButtons } from './ItemFields';
import type { PasteDraft } from './pasteDraft';
import { Field } from './ui';

/** 첫 단계. 공지 글과 과목을 적거나 캘린더 파일을 고른다. */
export function PasteStart({
  draft: { text, course },
  courses,
  items,
  set,
  onFile,
}: {
  draft: PasteDraft;
  courses: Course[];
  items: Item[] | null;
  set: (change: Partial<PasteDraft>) => void;
  onFile: (file: ReadFile) => void;
}) {
  return (
    <>
      <div className="field">
        <label htmlFor="notice">공지 글</label>
        <textarea
          id="notice"
          name="notice"
          className="notice-text"
          rows={9}
          autoComplete="off"
          spellCheck={false}
          aria-describedby="notice-hint"
          placeholder={'예: 중간고사 10월 20일(화) 오후 3시, 강의실 101\n과제 2는 10/23 23:59까지'}
          value={text}
          onChange={(event) => set({ text: event.target.value })}
        />
        <p id="notice-hint" className="hint">
          글은 이 브라우저 안에서만 읽어요. 서버로 보내지 않아요.
        </p>
      </div>
      <div>
        <Field
          label="과목"
          name="course"
          maxLength={60}
          autoComplete="off"
          value={course}
          onChange={(event) => set({ course: event.target.value })}
        />
        <CourseButtons courses={courses} value={course} onPick={(name) => set({ course: name })} />
      </div>
      <FileChoice courses={courses.map(({ name }) => name)} disabled={!items} onRead={onFile} />
    </>
  );
}
