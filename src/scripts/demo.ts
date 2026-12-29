// 첫 화면의 붙여넣기 체험. 앱과 같은 코드로 읽고, 글을 서버로 보내거나 저장하지 않는다.
import { addDays, daysBetween, formatDate, weekday } from '../../shared/kst';
import { readNotice, type Candidate } from '../../shared/parse';

const KIND = { exam: '시험', assignment: '과제' } as const;
export const MAX_TEXT = 40_000;

/** 직접 지은 예시. 언제 열어도 앞날의 날짜가 되게 오늘을 기준으로 만든다. */
export function sampleNotice(today: string): string {
  // 다다음 주 화요일
  const exam = addDays(today, ((2 - weekday(today) + 7) % 7) + 14);
  const long = (date: string) => {
    const [y, m, d] = date.split('-').map(Number);
    return `${y}년 ${m}월 ${d}일(${'일월화수목금토'[weekday(date)]})`;
  };
  return [
    '자료구조 중간고사 안내',
    `일시: ${long(exam)} 오후 3시`,
    '장소: 강의실 101',
    '범위: 1~5장',
    '',
    `과제 2는 ${long(addDays(exam, -5))} 23:59까지 제출하세요.`,
    '',
    `퀴즈 2는 ${long(addDays(exam, 9))} 3시에 봅니다.`,
  ].join('\n');
}

const escape = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function dDay(date: string, today: string) {
  const left = daysBetween(today, date);
  return left === 0 ? 'D-day' : left > 0 ? `D-${left}` : `D+${-left}`;
}

function row(item: Candidate, today: string): string {
  const details = [item.place, item.scope, item.submitMethod].filter(Boolean).join(' · ');
  return `<li class="found ${item.kind}">
    <p class="found-when">${item.date ? `<strong>${formatDate(item.date)}</strong> <span>${dDay(item.date, today)}</span>` : '<strong>날짜 없음</strong>'}</p>
    <div>
      <p class="found-meta"><span class="found-kind">${KIND[item.kind]}</span> ${item.time ?? '시각 미정'}</p>
      <p class="found-title">${escape(item.title || '제목 없음')}</p>
      ${details ? `<p class="found-details">${escape(details)}</p>` : ''}
      ${item.checks.length ? `<p class="found-check"><strong>확인 필요</strong> ${item.checks.map(escape).join(' ')}</p>` : ''}
    </div>
  </li>`;
}

export function resultHtml(text: string, today: string): string {
  if (!text.trim()) return '<p class="found-none">공지 글 칸에 받은 글을 붙여 넣어 보세요.</p>';
  if (text.length > MAX_TEXT) return '<p class="found-none">글이 너무 길어요. 4만 자 안으로 줄여 주세요.</p>';
  const { items, skipped } = readNotice(text, today);
  const dated = [...items].sort((a, b) => `${a.date ?? '9'}${a.time ?? '24'}`.localeCompare(`${b.date ?? '9'}${b.time ?? '24'}`));
  const list = dated.length
    ? `<ul class="found-list">${dated.map((item) => row(item, today)).join('')}</ul>`
    : '<p class="found-none">일정을 찾지 못했어요. 날짜와 시험, 과제라는 말이 함께 있어야 찾을 수 있어요.</p>';
  const left = skipped.length
    ? `<div class="found-skipped"><p>일정이 아니라고 보고 뺀 줄이에요. 빠진 것이 없는지 봐 주세요.</p><ul>${skipped.map((line) => `<li>${escape(line)}</li>`).join('')}</ul></div>`
    : '';
  return list + left;
}
