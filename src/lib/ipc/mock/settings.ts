import type { SettingsPatch } from '../commands';
import type { AppError } from '../types/AppError';
import type { Font } from '../types/Font';
import type { FontInfo } from '../types/FontInfo';
import type { Settings } from '../types/Settings';

/** `settings_get` 명령의 목 응답. 저장한 적 없는 설정이다. */
export const mockSettings: Settings = {
  'reader.mode': 'page',
  'reader.columns': 'auto',
  'reader.turn_animation': false,
  'typo.font': 'maru_buri',
  'typo.size': 19,
  'typo.line_height': 1.85,
  'typo.paragraph_spacing': 0,
  'typo.margin': 'normal',
  'typo.max_line': 38,
  'typo.align': 'left',
  'typo.indent': true,
  'theme.name': 'light',
  'theme.custom': null,
  'theme.follow_os': true,
  'theme.light_pair': 'light',
  'theme.dark_pair': 'dark',
  'library.sort': 'recent',
  'library.view': 'groups',
  'library.details': true,
  'update.enabled': true,
  'keys.custom': {},
};

const between = (min: number, max: number) => (value: unknown) =>
  typeof value === 'number' && value >= min && value <= max;
const whole = (min: number, max: number) => (value: unknown) =>
  Number.isInteger(value) && between(min, max)(value);
const oneOf =
  (...names: unknown[]) =>
  (value: unknown) =>
    names.includes(value);

const short = (value: unknown) => typeof value === 'string' && [...value].length <= 40;
const customKeys = (value: unknown) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const all = Object.entries(value);
  const fits = ([action, keys]: [string, unknown]) =>
    short(action) && Array.isArray(keys) && keys.length <= 8 && keys.every(short);
  return all.length <= 100 && all.every(fits);
};

/** Rust가 받는 값(crates/moon-library/src/store/settings.rs). 여기 없는 키는 확인하지 않는다. */
const accepts: Partial<Record<keyof Settings, (value: unknown) => boolean>> = {
  'reader.mode': oneOf('page', 'scroll'),
  'reader.columns': oneOf('auto', '1', '2'),
  'reader.turn_animation': oneOf(true, false),
  'typo.size': whole(14, 32),
  'typo.line_height': between(1.4, 2.4),
  'typo.paragraph_spacing': between(0, 1.5),
  'typo.margin': oneOf('narrow', 'normal', 'wide'),
  'typo.max_line': whole(30, 50),
  'typo.align': oneOf('left', 'justify'),
  'typo.indent': oneOf(true, false),
  'library.view': oneOf('groups', 'all'),
  'library.details': oneOf(true, false),
  'keys.custom': customKeys,
};

/** `settings_set` 명령의 목 응답. 하나라도 잘못됐으면 아무것도 바꾸지 않고 거절한다. */
export function mockSaveSettings(
  stored: Settings,
  patch: SettingsPatch,
  fonts: readonly FontInfo[],
): Settings {
  const next: Record<string, unknown> = { ...stored };
  for (const [name, value] of Object.entries(patch)) {
    const key = name as keyof Settings;
    const wrong = !(key in mockSettings) || (value !== null && accepts[key]?.(value) === false);
    if (wrong) throw { code: 'invalid_input', retry: false } satisfies AppError;
    next[key] = value ?? mockSettings[key];
  }
  const font = next['typo.font'] as Font;
  if (typeof font === 'object' && !fonts.some(({ id }) => id === font.user)) {
    throw { code: 'invalid_input', retry: false } satisfies AppError;
  }
  return next as Settings;
}
