/**
 * 스크롤이 끝에 닿았는지 볼 때 봐주는 오차(px).
 *
 * `scrollHeight`와 `clientHeight`는 반올림한 정수라 저마다 0.5까지, 둘의 차이는 1까지 어긋난다.
 * `scrollTop`은 소수지만 물리 픽셀에 맞춰지므로 한 칸까지 더 어긋난다. 화면 배율이 100% 이상이면 한 칸은
 * 1px을 넘지 않아 모두 더해 2px이다. 잰 값은 배율 125%에서 1.20px, 150%에서 1.33px이었다(#108).
 */
const END_ERROR = 2;

/** 끝까지 스크롤했는지. */
export const isAtBottom = ({ scrollTop, scrollHeight, clientHeight }: HTMLElement): boolean =>
  scrollHeight - clientHeight - scrollTop <= END_ERROR;
