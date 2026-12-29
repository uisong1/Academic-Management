import { RE_PLACE } from './cues';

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

/** 무엇을 내는지가 아니라 어떻게, 어디로, 몇 번째로 내는지를 적은 말 */
const MANNER = new RegExp(
  `^(?:${[
    '온라인|오프라인|비대면|대면|직접|방문|현장|서면|우편|이?메일|e-?mail|lms|e-?class|이클래스|이러닝|스마트|캠퍼스|스마트캠퍼스|클래스룸|구글|폼|구글폼|깃허브|github|블랙보드|과제함|게시판|홈페이지|링크|카페|카톡',
    '출력물?|인쇄물?|인쇄본|출력본|하드카피|종이|자필|수기|파일|pdf|hwp|zip|제출물|과제물|업로드|접속|응시|조교실?|조교님|교수님?|교수실|연구실|사무실|학과|학과사무실|과사',
    '형식|형태|양식|방법|방식|장소|제출처|이름|학번|비고|문의|최종|지각|추가|늦은|자동|최대|늦어도|마지막|이내|당일|시작|종료|각자|개인|팀별|조별|모든|전원|수강생|학생들?|총|첫|두|세|번째|중간|기말',
    '제출함|수거함|우편함|메일함|사물함|지참|포함|첨부|확인|검토|하나씩|한\\s?부|감점|벌점|조장|팀장|대표|수업|강의|시스템|스캔본|추후|주말|평일',
    '\\d{1,2}(?:차|번|회차?|번째|분반|조|반|주차)|[a-z가-힣]분반|(?:오전|오후|주간|야간|[월화수목금토](?:요일)?|[a-z])반|조별로|팀별로|각자가|\\d+',
  ].join('|')})(?:은|는|의)?$`,
  'i',
);
/** "PDF로", "메일로"처럼 방법을 적은 끝말 */
const BY = /(?:[a-z]|파일|메일|한글|워드|엑셀|링크|종이|형태)로$/i;

/** "결석자", "병결 학생"처럼 내는 사람을 적은 끝말 */
const WHO = /(?:학생|수강생|복학생|휴학생|결석생|지각생|신청자|대상자|해당자|희망자|참여자|참가자|불참자|결석자|결시자|지각자|제출자|대표자|인원)$/;

/** 과제·시험이 무엇인지 말해 주는 이름인가 */
export function namesTask(name: string): boolean {
  const words = name.replace(RE_PLACE, ' ').split(/\s+/).filter((w) => w !== '' && !isPlain(w));
  // "썸네일 만들어서", "파일 형식은 PDF로"는 하는 일이나 방법이다.
  if (words.length === 0 || BY.test(words.at(-1)!) || WHO.test(words.at(-1)!) || isLeftover(words.at(-1)!)) return false;
  return /[가-힣a-z]{2}/i.test(words.filter((w) => !MANNER.test(w) && !WHO.test(w)).join(' '));
}
/** 이름은 아니지만 몇 번째 제출인지 알려 주는 말: "2차 제출" */
export const ORDINAL = /^(?:\d{1,2}차|중간|최종|(?:첫|두|세)\s?번째)\s/;
