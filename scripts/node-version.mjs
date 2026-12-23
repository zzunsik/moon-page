// 낮은 Node에는 import.meta.main이 없어, 이 값을 보고 시작하는 스크립트가 아무 일도 하지 않고 성공으로
// 끝난다(#12). 그런 스크립트는 이 파일을 맨 먼저 가져와 오류로 끝낸다.
// https://nodejs.org/api/esm.html#importmetamain

if (import.meta.main === undefined) {
  console.error(
    `Node ${process.versions.node}에서는 돌지 않습니다. .nvmrc에 적힌 버전을 씁니다(nvm use).`,
  );
  process.exit(2);
}
