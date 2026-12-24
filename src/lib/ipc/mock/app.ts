import type { AppInfo } from '../types/AppInfo';

/** `app_info` 명령의 목 응답. */
export const mockAppInfo: AppInfo = {
  version: '9.8.7',
  webview_version: '120.0.0.0',
  notices_available: false,
};

/**
 * `app_notices` 명령의 목 응답. 실제 고지처럼 약 40만 자다. 이름과 문장은 지어냈고, HTML처럼 보이는
 * 글도 들어 있다.
 */
export const mockNotices: string = [
  'Moon Page에 든 다른 프로그램과 글꼴의 라이선스입니다.\n',
  ...Array.from({ length: 640 }, (_, i) =>
    [
      `등대 묶음 ${i + 1} <b>굵게</b>`,
      '',
      ...Array.from({ length: 10 }, () => '달빛은 누구나 쓰고 고치고 나눌 수 있습니다. '.repeat(2)),
      '',
    ].join('\n'),
  ),
  '고지의 끝 <img src="x" alt="달">\n',
].join('\n');
