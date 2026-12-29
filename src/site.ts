import { LEGAL_DATE } from '../shared/legal';
import wrangler from '../wrangler.toml?raw';

export const SITE_NAME = '시험과제 달력';

/** 가입 버튼의 말은 서버 설정(wrangler.toml)을 그대로 따른다. */
export const SIGNUP_OPEN = /^SIGNUP_OPEN\s*=\s*"true"/m.test(wrangler);

/**
 * 검색엔진이 주는 확인 값. content="..." 안의 글자만 넣는다. 비어 있으면 태그를 만들지 않는다.
 * 모두에게 보이는 값이라 비밀이 아니다. 받는 법은 HUMAN_TODO.md 6번.
 */
export const GOOGLE_VERIFICATION = '';
export const NAVER_VERIFICATION = '';

/**
 * 처리방침과 약관에 공개되는 값. 사용자가 공개해도 된다고 직접 준 값만 넣는다(HUMAN_TODO.md 1번).
 * 셋 다 채우면 /privacy/, /terms/와 화면 아래 링크가 생긴다. 하나라도 비면 생기지 않는다.
 */
export const OPERATOR_NAME = '';
export const CONTACT_EMAIL = '';
/** 시행일은 서버도 쓰므로 shared/legal.ts에서 고친다. */
export { LEGAL_DATE };

export const LEGAL_READY = Boolean(OPERATOR_NAME && CONTACT_EMAIL && LEGAL_DATE);
/** 초안을 내 컴퓨터에서만 볼 때: LEGAL_PREVIEW=1 npm run build */
export const LEGAL_PREVIEW = !LEGAL_READY && import.meta.env.LEGAL_PREVIEW === '1';

if (SIGNUP_OPEN && !LEGAL_READY) {
  throw new Error('처리방침과 약관 없이 가입을 열 수 없어요. src/site.ts의 운영자 이름, 문의 이메일, 시행일을 먼저 채우세요.');
}

export const longDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${y}년 ${m}월 ${d}일`;
};
