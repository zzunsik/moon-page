/** 장 제목 앞의 번호. 뒤에 제목이 더 있을 때만 번호 줄로 나눈다(docs/DESIGN.md 4.2절). */
const NUMBERED = /^(제?\s?\d+\s?[장화편부권회막절])(\s+\S.*)$/su;

/** 장 제목을 번호 줄과 나머지로 나눈다. 둘을 이으면 원래 글이다. */
export function splitNumber(title: string): [number: string, rest: string] | null {
  const found = NUMBERED.exec(title);
  return found && [found[1], found[2]];
}
