/**
 * 하나가 실패해도 `steps`를 차례로 모두 하고, 끝난 뒤에 실패를 알린다(#66). 정리를 건너뛰면 바꾼 Windows 설정이
 * 남고, 닫지 않은 프로세스가 시험을 붙잡아 실패한 까닭도 찍히지 않는다. `after`를 나눠 적어도 node:test는 처음
 * 실패한 것에서 멈춘다.
 */
export async function cleanUp(...steps) {
  const errors = [];
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      console.error(error); // 준비하다 이미 실패했으면 node:test는 여기서 던진 오류를 알리지 않는다
      errors.push(error);
    }
  }
  if (errors.length > 0) throw errors[0];
}
