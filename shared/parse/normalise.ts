import { blank } from './types';

// ── 글자 정리 ─────────────────────────────────────────────────────────

export function normalize(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[\u27a1\u2b95]/g, '→')
    .replace(/[\u2753\u2754\u2049]/g, '?')
    .replace(/\p{Extended_Pictographic}|\ufe0f/gu, ' ')
    .replace(/\r\n?|[\u2028\u2029\u000b\f]/g, '\n')
    .replace(/[\u200b-\u200d\u2060\ufeff\u0001]/g, '')
    .replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[^\S\n\t]/g, ' ')
    .replace(/[\u301c\u223c\u2053\u02dc]/g, '~')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u2236\ua789]/g, ':')
    .replace(/[\u2044\u2215]/g, '/')
    .replace(/[【〔［]/g, '[')
    .replace(/[】〕］]/g, ']');
}

const STAMP = String.raw`20\d{2}(?:년 ?|[.\-/] ?)\d{1,2}(?:월 ?|[.\-/] ?)\d{1,2}(?:일|\.)?`;
const CHAT_DAY = new RegExp(`^[\\s-]*${STAMP}\\s*[일월화수목금토]요일[\\s-]*$`);
const CHAT_LINE = new RegExp(`^\\s*\\[?${STAMP},?\\s*(?:오전|오후)?\\s*\\d{1,2}:\\d{2}\\]?,\\s*[^:]{1,30} : `);
const CHAT_PC = /^\s*\[[^\]\n]{1,30}\]\s*\[(?:오전|오후)\s*\d{1,2}:\d{2}\]/;

/** 메신저가 붙인 시각, 주소, 전화번호를 같은 길이의 빈칸으로 바꾼다. "과제 7 0425 2359"는 전화번호가 아니다. */
export function mask(line: string): string {
  if (line.length < 80 && CHAT_DAY.test(line)) return blank(line);
  return line
    .replace(CHAT_PC, blank)
    .replace(CHAT_LINE, blank)
    .replace(/(?:https?:\/\/|www\.)[^\s가-힣]{1,2000}/gi, blank)
    .replace(/[\w.+-]{1,64}@[\w.-]{1,100}/g, blank)
    .replace(/(?<!\d)(?:(?:\+82[- ]?)?0\d{1,2}|\+82[- ]?\d{1,2}|\d{1,3}(?=[-.)]))[-. )]{1,2}\d{3,4}[-. ]\d{4}(?!\d)/g, blank)
    .replace(/(?<!\d)1[568]\d\d-\d{4}(?!\d)/g, blank);
}
