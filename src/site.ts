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

export const longDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${y}년 ${m}월 ${d}일`;
};
