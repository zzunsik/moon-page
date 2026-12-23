/**
 * 한글을 조합하는 중의 Enter는 조합만 끝낸다(NF-ENV-06). 폼 안의 글자 칸이 `onkeydown`에 단다. 막지 않으면
 * 폼이 조합 중인 글로 제출된다.
 */
export function keepComposing(event: KeyboardEvent): void {
  if (event.key === 'Enter' && event.isComposing) event.preventDefault();
}
