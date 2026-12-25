/** 글꼴이 올 때마다 부를 것. */
const listeners = new Set<() => void>();
/** 오기를 기다리는 글꼴. 온 것을 알리면 뺀다. */
const waiting = new Set<FontFace>();

const arrived = () => {
  for (const listener of listeners) listener();
};

function awaitFonts() {
  for (const face of document.fonts) {
    if (face.status === 'loaded' || waiting.has(face)) continue;
    waiting.add(face);
    face.loaded.then(
      () => waiting.delete(face) && arrived(),
      // 쓸 수 없는 글꼴이면 대체 글꼴 그대로라 할 일이 없다.
      () => waiting.delete(face),
    );
  }
}

/**
 * 왔지만 아직 알리지 않은 글꼴이 있으면 지금 알린다. 스크롤을 독자가 옮긴 것인지 보기 전, 쪽을
 * 넘기기 전, 지금 자리를 묻거나 저장하기 전에 부른다.
 *
 * 글꼴의 `loaded`는 글이 다시 놓이고 브라우저가 스크롤을 옮긴 뒤에 끝나기도 한다. `status`는 그 전에
 * 바뀐다(#170).
 */
export function catchUpFonts(): void {
  const late = [...waiting].filter(({ status }) => status === 'loaded');
  if (late.length === 0) return;
  for (const face of late) waiting.delete(face);
  arrived();
}

/**
 * 글꼴이 하나 올 때마다 부른다. 글이 다시 놓이면 자리를 맞추는 데 쓴다. 돌려준 함수를 부르면 그만 듣는다.
 *
 * `loadingdone`만 들으면 늦다. 그 이벤트는 불러오던 글꼴이 모두 와야 나는데, 글은 글꼴이 하나 올 때마다
 * 다시 놓인다. 그사이에 브라우저가 옮긴 스크롤을 독자가 움직인 것으로 보고 틀린 위치를 저장하거나, 앞서 센
 * 쪽 번호로 쪽을 넘긴다(#150). `loaded`도 스크롤 이벤트보다 늦을 수 있어, 스크롤을 듣는 화면은
 * `catchUpFonts`도 부른다.
 */
export function onFontsArrive(listener: () => void): () => void {
  awaitFonts();
  listeners.add(listener);
  // 부른 뒤에 더한 글꼴은 불러오기 시작할 때부터 기다린다.
  document.fonts.addEventListener('loading', awaitFonts);
  document.fonts.addEventListener('loadingdone', listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) document.fonts.removeEventListener('loading', awaitFonts);
    document.fonts.removeEventListener('loadingdone', listener);
  };
}
