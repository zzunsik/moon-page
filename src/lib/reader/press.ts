type Press = Pick<KeyboardEvent, 'key' | 'repeat'>;

/**
 * 누르고 있어 되풀이된 Enter나 Space인지. 초점이 저절로 옮겨 온 단추에서는 앞의 단추를 누른 키가 이어서
 * 눌리지 않게 막아야 한다.
 */
export function isHeldPress({ key, repeat }: Press): boolean {
  return repeat && (key === 'Enter' || key === ' ');
}

/** 두 번 누르기의 둘째인지. 첫 번에 화면이 바뀌면 그 자리에 온 다른 단추가 눌린다. */
export function isSecondClick({ detail }: Pick<MouseEvent, 'detail'>): boolean {
  return detail > 1;
}
