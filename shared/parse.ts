// 공지 글에서 시험과 과제 일정을 찾는다. 브라우저 안에서만 돌고 글을 밖으로 보내지 않는다.
//
// 가장 중요한 약속: 틀릴 수 있는 날짜, 시각, 종류를 checks가 빈 채로 내보내지 않는다.
// 그래서 "이상하면 표시"가 아니라, 읽은 근거가 모두 갖춰졌을 때만 checks를 비운다.
//
// 순서: 글자 정리 → 줄마다 날짜·시각 토큰 찾기 → 문장·쉼표 단위로 나누기 → 다른 일의 날짜 빼기 → 단위를 묶어 후보 만들기.
// 걸리는 시간은 글 길이에 거의 비례해야 한다. 정규식의 반복 횟수를 묶는 것만으로는 부족하다. 한 줄에 날짜가
// 수천 개일 수 있으므로, 줄 전체를 보는 검사는 단위마다 한 번만 하고 날짜마다 할 일은 그 둘레만 본다.
// tests/parse.test.ts가 1만 자와 4만 자의 시간을 견준다.
//
// 안쪽 구현은 parse/에 있다: normalise, times, dates, cues, owners(옛 날짜와 새 날짜가 같은 과제의 것인지),
// units(단위 나누기), topics(날짜의 임자와 취소), words(이름이 될 수 없는 낱말), details(장소, 범위, 제목), candidates(종류, 날짜, 시각, 제목 고르기), merge(겹친 후보 합치기),
// skipped(넣지 않은 날짜의 원문 줄).
export type { Candidate } from './parse/types';
export { parseNotice, readNotice } from './parse/candidates';
