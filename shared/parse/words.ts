// ── 이름이 될 수 없는 낱말 ────────────────────────────────────────────
//
// 과제·시험 바로 앞의 말은 "자료구조 과제"처럼 이름일 수도, "확진자가 많아 레포트 1"처럼 앞 문장의 끝일 수도 있다.
// 이어 주는 어미, 조사, 일정을 다루는 말로 끝나면 이름이 아니라고 본다. "한국어", "비판적 사고"처럼
// 끝 글자가 어미와 같은 이름씨가 많아서 어미 앞의 글자까지 본다.

const last = (word: string, back = 1): number => word.charCodeAt(word.length - back) - 0xac00;
const isSyllable = (code: number): boolean => code >= 0 && code < 11172;
const vowel = (code: number): number => Math.floor((code % 588) / 28);
const closed = (code: number): boolean => code % 28 > 0;

const JOSA = /[가-힣](?:에서|에게|께서|한테|에|부터|까지|마다|보다|처럼|만큼|밖에|조차|이라|라고|다고|으로|로서|로써|대로|에는|때문|덕분|까지였던|까지인)$/;
const ENDING = new RegExp(
  [
    // 많아서, 끝나서, 하므로, 바쁘니까, 있는데, 했지만
    '(?:[아어여해려워겨져춰나가와]|이?라)서|므로|니까|[는은인한]데|지만|면서|도록|려고|자마자|든지|거나',
    '(?:으|하|되|이|시)(?:면|며)|(?:하|되|이|있|없|았|었|했|됐|맞|않)고|(?:있|없|늦|하|되|않|쉽|어렵)게|[하되으]니|[하되]여',
    '(?:있|없|늦|길|넣|늘|줄|겹|걸|들|열|묶|떨|싫|힘들|적|젖|접|되|만들)어',
    '(?:위|인|대|통|의|관|따|정|못|잘)해|[가-힣]{2}(?<!이|독|재|손|오|피|견|공|양)해',
    '된|되는|하는|했던|되던|하던|시킨|[였었]던|이던|있는|없는|않은|같은|다른|드린|알린|(?:중요|필요|간단|급|특별|안내|공지|말|말씀|예고|통보|계획)한',
    '니다|습니까|[어아해]요|세요|네요|군요',
  ].map((x) => `(?:${x})`).join('|')
    .replace(/^.*$/, '(?:$&)$'),
);
/** 앞말에 기대어 쓰는 말: "안내한 대로", "바뀐 것은" */
const BOUND = /^(?:대로|것[은이을도만]?|이는|때|중|뿐)$/;
/** ㅕ, ㅝ로 끝나는 이름씨. 나머지("밀려", "바꿔", "겹쳐")는 줄어든 풀이말이다. */
const VOWEL_NOUN = /(?:참여|기여|수여|부여|배려|고려|격려|염려|관여|우려)$/;
/** 그 자체로 이름이 될 수 없는 말 */
const PLAIN = new RegExp(
  `^(?:${[
    '오전|오후|저녁|아침|밤|새벽|지금|현재|오늘|어제|내일|이제|아직|이미|다시|곧|바로|먼저|우선|일단|드디어|혹시|모두|꼭|반드시|매우|너무|많이|조금|더|또|또한|즉|및|등|아|야|네|자',
    '그리고|단|다만|하지만|그러나|한편|이에|따라|그래서|따라서|그런데|근데|그럼|이번|본|우리|저희|얘들아|여러분|안녕하세요|대신|위|아래|관계로|학기|해당',
    '원래|기존|당초|본래|변경|변동|연장|연기|수정|정정|조정|확정|취소|없이|새|신규|바뀐|이전|이후|전|후|안내|공지|알림|일정|날짜|일시|일자|시간|시각|기한|기간|마감일?|제출일?|예정|시험일|제출',
    '\\d{1,2}[.)]?|[-*•·▶■□○●◦※~]+',
  ].join('|')})$`,
);

/** 이름 사이에 끼어도 되지만 그 자체로는 이름이 아닌 낱말인가: "자료구조 이번 과제"의 이번 */
export const isPlain = (word: string): boolean => PLAIN.test(word);

/** 조사나 어미로 끝나 앞 절의 끝인 낱말인가. 이 앞의 말은 이름과 이어지지 않는다. */
export function isLeftover(word: string): boolean {
  // 학번이나 과목 코드도 이름이 아니다.
  if (BOUND.test(word) || JOSA.test(word) || ENDING.test(word) || /\d{5}/.test(word)) return true;
  if (word.length < 2) return false;
  const [end, before] = [last(word), last(word, 2)];
  if (!isSyllable(end) || !isSyllable(before)) return false;
  // "많아", "좋아", "받아": 받침 있는 ㅏ·ㅗ 뒤의 "아"
  if (word.length === 2 && word.endsWith('아') && closed(before) && (vowel(before) === 0 || vowel(before) === 8)) return true;
  if (!closed(end) && (vowel(end) === 6 || vowel(end) === 14) && !VOWEL_NOUN.test(word)) return true;
  if (word.length < 3 || /(?:평가|국가|작가|전문가|추가|주가|물가|원가|증가|풀이|놀이|길이|높이|깊이|차이)$/.test(word)) return false;
  // 받침에 맞는 조사가 붙은 말("교수님이", "확진자가")
  return /[은는이가을를]$/.test(word) && closed(before) === /[은이을]$/.test(word);
}

/** 글 끝에 이어진 이름 낱말을 max개까지 고른다. */
export function nameWords(text: string, max: number): string[] {
  const out: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean).reverse()) {
    if (isPlain(word)) continue;
    if (out.length === max || isLeftover(word)) break;
    out.unshift(word);
  }
  return out;
}
