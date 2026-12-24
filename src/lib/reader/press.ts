/** 두 번 누르기의 둘째인지. 첫 번에 화면이 바뀌면 그 자리에 온 다른 단추가 눌린다. */
export function isSecondClick({ detail }: Pick<MouseEvent, 'detail'>): boolean {
  return detail > 1;
}
