/**
 * 실제 앱 계측(docs/architecture.md 9장). `VITE_PERF=1`로 묶을 때만 `performance.mark`를 남긴다. 배포
 * 화면에는 이름도 남지 않는다(perf.test.ts). `scripts/perf-app.mjs`가 읽는다.
 *
 * 이름은 여기 적은 것만 쓴다. 본문, 파일 이름, 경로, 검색어를 넣지 않는다.
 */
const on = import.meta.env.VITE_PERF === '1';

/** 서재에 책이 보인 때. */
export function markLibrary(): void {
  if (on) afterPaint('library_shown');
}

/** 책의 첫 화면이 보인 때. */
export function markPage(): void {
  if (on) afterPaint('page_shown');
}

/** 조각을 달라고 한 때와 받은 때. */
export function markSegment<T>(answer: Promise<T>): Promise<T> {
  if (on) {
    performance.mark('segment_start');
    void answer.then(
      () => performance.mark('segment_end'),
      () => {},
    );
  }
  return answer;
}

/** 지금 바꾼 화면을 그린 프레임이 끝난 때를 남긴다. */
function afterPaint(name: string): void {
  requestAnimationFrame(() => setTimeout(() => performance.mark(name)));
}
