export type Kind = 'exam' | 'assignment';

export interface ItemInput {
  kind: Kind;
  title: string;
  courseName: string;
  dueDate: string;
  dueTime: string | null;
  place: string;
  scope: string;
  submitMethod: string;
}

export interface Item extends ItemInput {
  id: string;
  courseId: string;
  done: boolean;
  /** 캘린더 파일에서 온 일정의 UID를 SHA-256한 값(소문자 16진수 64자) */
  sourceKey: string | null;
}

export type ImportItem = ItemInput & { sourceKey?: string };

/** 가져오기로 바꾸는 일정. 날짜와 시각만 바뀐다. */
export interface ImportUpdate {
  itemId: string;
  dueDate: string;
  dueTime: string | null;
}

export interface Course {
  id: string;
  name: string;
  itemCount: number;
}

export const FREE_IMPORTS = 5;
/** 학기권 기간 */
export const PASS_DAYS = 180;

export interface Me {
  user: { email: string };
  /** used는 학기권 기간 밖에 쓴 횟수. 학기권이 있으면 limit은 null(한도 없음) */
  imports: { used: number; limit: number | null };
  pass: { endsAt: number } | null;
  /** 켜 둔 캘린더 구독 주소. 주소 자체는 만들 때만 알려 준다. */
  feed: { createdAt: number } | null;
}
