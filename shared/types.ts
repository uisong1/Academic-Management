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
}

export interface Course {
  id: string;
  name: string;
  itemCount: number;
}

export const FREE_IMPORTS = 5;

export interface Me {
  user: { email: string };
  imports: { used: number; limit: number };
}
