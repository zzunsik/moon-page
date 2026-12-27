// 찍은 그림의 픽셀을 본다. 함수는 모두 페이지 안에서 돈다. PNG를 푸는 일을 브라우저가 하기 때문이다.
// 그림은 base64로 넘긴다. tests/smoke/도 쓴다.

/** `after`에서 `before`와 명암비 3:1 넘게 달라진 픽셀의 수. */
export async function changedPixels([before, after]: readonly string[]): Promise<number> {
  const pixels = async (png: string) => {
    const bytes = Uint8Array.from(atob(png), (each) => each.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes]));
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height).data;
  };
  /** WCAG의 상대 휘도. */
  const luminance = (data: Uint8ClampedArray, at: number) => {
    const [red, green, blue] = [0, 1, 2].map((i) => {
      const value = data[at + i] / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [from, to] = [await pixels(before), await pixels(after)];
  let changed = 0;
  for (let at = 0; at < from.length; at += 4) {
    const [a, b] = [luminance(from, at), luminance(to, at)];
    if ((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 3) changed += 1;
  }
  return changed;
}

/** 두 그림에서 눈에 띄게 다른 픽셀의 수. 다시 그릴 때 한두 단계 달라지는 색은 세지 않는다. */
export async function differentPixels([before, after]: readonly string[]): Promise<number> {
  const pixels = async (png: string) => {
    const bytes = Uint8Array.from(atob(png), (each) => each.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes]));
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height).data;
  };
  const [from, to] = [await pixels(before), await pixels(after)];
  let different = Math.abs(from.length - to.length) / 4;
  for (let at = 0; at < Math.min(from.length, to.length); at += 4) {
    if ([0, 1, 2].some((i) => Math.abs(from[at + i] - to[at + i]) > 8)) different += 1;
  }
  return different;
}

/**
 * 그림의 가장 또렷한 경계. 옆 픽셀과의 밝기 차이 가운데 가장 큰 것을 그림 전체의 밝기 차이로 나눈다.
 * 화면 배율에 맞춰 그리면 선의 경계가 한두 픽셀이라 1에 가깝고, 작은 그림을 2배로 늘리면 0.5쯤 된다.
 */
export async function sharpness(png: string): Promise<number> {
  const bytes = Uint8Array.from(atob(png), (each) => each.charCodeAt(0));
  const image = await createImageBitmap(new Blob([bytes]));
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, image.width, image.height);
  const light = (x: number, y: number) => {
    const at = (y * image.width + x) * 4;
    return data[at] + data[at + 1] + data[at + 2];
  };
  let [least, most, step] = [Infinity, -Infinity, 0];
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const here = light(x, y);
      least = Math.min(least, here);
      most = Math.max(most, here);
      if (x > 0) step = Math.max(step, Math.abs(here - light(x - 1, y)));
    }
  }
  return step / (most - least);
}

/** 자리마다 가장 밝은 픽셀과 가장 어두운 픽셀의 명암비. 글이 바탕과 같은 색이면 1이다. */
export async function contrasts({ png, areas }: { png: string; areas: Area[] }): Promise<number[]> {
  const bytes = Uint8Array.from(atob(png), (each) => each.charCodeAt(0));
  const image = await createImageBitmap(new Blob([bytes]));
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
  context.drawImage(image, 0, 0);
  return areas.map(({ x, y, width, height }) => {
    const { data } = context.getImageData(x, y, width, height);
    let [least, most] = [Infinity, -Infinity];
    for (let at = 0; at < data.length; at += 4) {
      const [red, green, blue] = [0, 1, 2].map((i) => {
        const value = data[at + i] / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      least = Math.min(least, luminance);
      most = Math.max(most, luminance);
    }
    return (most + 0.05) / (least + 0.05);
  });
}

export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}
