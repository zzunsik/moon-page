// 화면 시험 서버의 포트를 정한다(#89). playwright.config.ts와 tests/ui/vite.config.ts가 같은 값을 써야 한다.
// 여러 워크트리에서 화면 시험을 함께 돌릴 때 UI_TEST_PORT로 서로 다른 포트를 준다.

/** @param {Record<string, string | undefined>} env */
export function uiPort(env = process.env) {
  const value = env.UI_TEST_PORT || '4173';
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > 65535) {
    throw new Error(`UI_TEST_PORT는 1~65535의 정수여야 합니다. 받은 값: "${value}"`);
  }
  return port;
}
