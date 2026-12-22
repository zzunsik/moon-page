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

/** `from`에서 `to`로 `ratio`만큼 간 색. */
function mix(from: string, to: string, ratio: number): string {
  const channels = [1, 3, 5].map((start) => {
    const [a, b] = [from, to].map((color) => parseInt(color.slice(start, start + 2), 16));
    return Math.round(a + (b - a) * ratio)
      .toString(16)
      .padStart(2, '0');
  });
  return `#${channels.join('')}`;
}

/**
 * 사용자 색 위에 놓을 흐린 글자색(docs/DESIGN.md 3.4절).
 *
 * 글자색을 바탕 쪽으로 많아야 35% 옅게 하되, 바탕과의 대비를 4.5:1 이상으로 남긴다. 글자색부터
 * 4.5:1에 못 미치면 넘을 때까지 검정이나 흰색 쪽으로 옮긴다.
 */
export function mutedOn(background: string, text: string): string {
  const reads = (color: string) => contrast(color, background) >= MIN_TEXT_CONTRAST;
  for (let percent = 35; percent >= 0; percent -= 1) {
    const color = mix(text, background, percent / 100);
    if (reads(color)) return color;
  }
  const lighter = luminance(text) > luminance(background);
  const [near, far] = lighter ? ['#ffffff', '#000000'] : ['#000000', '#ffffff'];
  // 중간 밝기 바탕은 검정과 흰색 가운데 하나만 4.5:1을 넘을 수 있다.
  const extreme = reads(near) ? near : far;
  for (let percent = 1; percent < 100; percent += 1) {
    const color = mix(text, extreme, percent / 100);
    if (reads(color)) return color;
  }
  return extreme;
}

/** 화면에 보일 대비 값. 기준에 못 미친 값이 기준과 같아 보이지 않게 내림한다. */
export function formatContrast(ratio: number): string {
  return (Math.floor(ratio * 100) / 100).toFixed(2);
}
