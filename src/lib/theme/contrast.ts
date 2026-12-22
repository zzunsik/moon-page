/** `#rrggbb` 색의 상대 휘도(WCAG 2.x). 0은 검정, 1은 흰색이다. */
export function luminance(color: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const channel = parseInt(color.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 두 `#rrggbb` 색의 대비. 1부터 21까지다(WCAG 2.x, 순서는 상관없다). */
export function contrast(a: string, b: string): number {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
}

/** 사용자 색의 본문 대비가 이보다 낮으면 경고한다(THEME-05). */
export const MIN_TEXT_CONTRAST = 4.5;

/** 화면에 보일 대비 값. 기준에 못 미친 값이 기준과 같아 보이지 않게 내림한다. */
export function formatContrast(ratio: number): string {
  return (Math.floor(ratio * 100) / 100).toFixed(2);
}
