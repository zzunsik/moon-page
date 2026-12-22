import type { Settings } from '../types/Settings';

/** `settings_get` 명령의 목 응답. 저장한 적 없는 설정이다. */
export const mockSettings: Settings = {
  'reader.mode': 'page',
  'reader.columns': 'auto',
  'typo.font': 'maru_buri',
  'typo.size': 19,
  'typo.line_height': 1.85,
  'typo.paragraph_spacing': 0,
  'typo.margin': 'normal',
  'typo.max_line': 38,
  'typo.align': 'justify',
  'typo.indent': true,
  'theme.name': 'light',
  'theme.custom': null,
  'theme.follow_os': true,
  'theme.light_pair': 'light',
  'theme.dark_pair': 'dark',
  'library.sort': 'recent',
  'update.enabled': true,
};
