/**
 * 화면 문구 전부. 화면에 보이는 글자는 이 파일에만 둔다(APP-01).
 *
 * 키 이름: `<화면이나 영역>.<대상>[.<상태나 역할>]`. 영문 소문자, 숫자, 밑줄만 쓰고 점으로 나눈다.
 * 오류 문구는 `error.<오류 코드>.title`과 `error.<오류 코드>.action`이다(docs/architecture.md 3.5절).
 * 바뀌는 값은 `{이름}`으로 적고 `text(key, { 이름: 값 })`으로 채운다.
 */
export const ko = {
  'app.name': 'Moon Page',
  'start.notice': '읽을 TXT 소설을 여는 기능은 곧 추가됩니다.',
  'start.version.loading': '버전 확인 중',
  'start.version.ready': '버전 {version}',
  'start.version.failed': '버전을 불러오지 못했습니다.',
} as const;

export type StringKey = keyof typeof ko;

/** 키에 맞는 화면 문구를 돌려준다. 채울 값을 빠뜨리면 예외를 던진다. */
export function text(key: StringKey, values: Record<string, string | number> = {}): string {
  return ko[key].replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) {
      throw new Error(`문구 ${key}에 넣을 값이 없습니다: ${name}`);
    }
    return String(value);
  });
}
