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
/** 학기권 가격(원, 세금 포함) */
export const PASS_PRICE = 4900;
/** 결제한 때부터 스스로 전액 환불할 수 있는 날수 */
export const REFUND_DAYS = 7;

export interface Me {
  user: { email: string };
  /** used는 학기권 기간 밖에 쓴 횟수. 학기권이 있으면 limit은 null(한도 없음) */
  imports: { used: number; limit: number | null };
  pass: { endsAt: number } | null;
  /** 켜 둔 캘린더 구독 주소. 주소 자체는 만들 때만 알려 준다. */
  feed: { createdAt: number } | null;
  billing: {
    /** 지금 이 계정이 학기권을 살 수 있는지 */
    available: boolean;
    /** 끝낸 결제 하나. refunding은 환불을 요청했지만 결과를 아직 모르는 것 */
    purchase: { id: string; paidAt: number; refundUntil: number; status: 'paid' | 'refunding' | 'refunded' } | null;
  };
}

/** 마감 전 알림의 상태. 푸시 주소 자체는 알려 주지 않는다. */
export interface Reminders {
  /** 브라우저가 구독할 때 쓰는 서버의 공개 키 */
  publicKey: string;
  /** 지금 실제로 쓰는 값(분). 학기권이 없으면 하루 전만 남는다. */
  offsets: number[];
  /** 여러 개를 고를 수 있는지(학기권) */
  multiple: boolean;
  /** 이 로그인으로 켜 둔 푸시 주소의 SHA-256(소문자 16진수). 없으면 null */
  device: string | null;
  /** 이 계정에서 알림을 켜 둔 기기 수 */
  devices: number;
  /** 이 로그인이 끝나는 시각. 알림도 이때 멈춘다. 앱을 열면 늘어난다. */
  until: number;
}
