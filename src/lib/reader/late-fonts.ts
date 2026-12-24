/** 글꼴이 올 때마다 부를 것. */
const listeners = new Set<() => void>();
/** 오기를 기다리는 글꼴. 한 글꼴을 한 번만 기다린다. */
const awaited = new WeakSet<FontFace>();

const arrived = () => {
  for (const listener of listeners) listener();
};

function awaitFonts() {
  for (const face of document.fonts) {
    if (face.status === 'loaded' || awaited.has(face)) continue;
    awaited.add(face);
    // 쓸 수 없는 글꼴이면 대체 글꼴 그대로라 할 일이 없다.
    face.loaded.then(arrived, () => {});
  }
}

/**
 * 글꼴이 하나 올 때마다 부른다. 글이 다시 놓이면 자리를 맞추는 데 쓴다. 돌려준 함수를 부르면 그만 듣는다.
 *
 * `loadingdone`만 들으면 늦다. 그 이벤트는 불러오던 글꼴이 모두 와야 나는데, 글은 글꼴이 하나 올 때마다
 * 다시 놓인다. 그사이에 브라우저가 옮긴 스크롤을 독자가 움직인 것으로 보고 틀린 위치를 저장하거나, 앞서 센
 * 쪽 번호로 쪽을 넘긴다(#150). `loaded`는 글꼴이 온 그 작업 안에서 끝나므로 그리기나 다른 이벤트보다 먼저다.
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
