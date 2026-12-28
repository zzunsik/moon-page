// 앱의 창을 옮기고, 창과 웹뷰의 크기를 읽는다.

/**
 * 창이 `check`를 채우고 웹뷰가 그 크기로 다시 그려질 때까지 기다린 뒤, 웹뷰가 있는 자리(화면의 px)와 최대화했는지를
 * 돌려준다. 창을 바꾸면 창의 자리가 먼저 바뀌고 `innerWidth`는 조금 뒤에 바뀐다(#193).
 */
export async function waitForPlace(driver, input, check, message, timeout = 15_000) {
  let place;
  let page;
  await driver.wait(
    async () => {
      place = await input.place();
      const [width, height, scale] = await driver.executeScript(
        'return [innerWidth, innerHeight, devicePixelRatio]',
      );
      page = [width * scale, height * scale];
      const { left, top, right, bottom } = place;
      // 배율이 100%가 아니면 innerWidth가 반올림돼 1px쯤 다르다.
      const drawn = [right - left, bottom - top].every((px, i) => Math.abs(px - page[i]) <= scale);
      return drawn && check(place);
    },
    timeout,
    () => `${message}: 창 ${JSON.stringify(place)}, 웹뷰 ${page?.join('×')}`,
  );
  return place;
}

/**
 * 최대화하지 않은 창을 화면의 픽셀 `x`, `y`에 테두리를 포함한 `width`×`height`로 옮기고, 창과 웹뷰가 그렇게 될
 * 때까지 기다린다. 다른 곳에 남으면 실패한다(#198). WebDriver의 `setRect`는 앱의 창이 아니라 웹뷰만 바꾸므로 쓰지
 * 않는다(#219).
 */
export async function putWindow(driver, input, [x, y, width, height], timeout) {
  await input.put(x, y, width, height);
  const wanted = [x, y, x + width, y + height];
  return waitForPlace(
    driver,
    input,
    ({ maximized, outer }) => !maximized && wanted.every((px, i) => px === outer[i]),
    `창을 왼쪽 ${x}, 위 ${y}, ${width}×${height}으로 옮기지 못했다`,
    timeout,
  );
}
