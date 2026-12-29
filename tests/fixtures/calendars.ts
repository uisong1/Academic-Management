// 시험에 쓰려고 지어낸 달력 파일. 어떤 학교 서비스에서 받은 것이 아니다.
export const vevent = (...lines: string[]) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT'];

export const calendar = (...blocks: string[][]) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//fixture//KO', ...blocks.flat(), 'END:VCALENDAR', ''].join('\r\n');

/** 제목과 시작 한 줄만 있는 일정 */
export const one = (summary: string, start = 'DTSTART:20270420T060000Z', ...more: string[]) =>
  calendar(vevent(`UID:u-${summary}`, `SUMMARY:${summary}`, start, ...more));
