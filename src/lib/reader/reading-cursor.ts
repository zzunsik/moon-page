import { focusAside, focusedByPress, restoreTabStart } from './tab-start';

/** 줄이 초점을 갖고 있는 시간(ms). 너무 짧으면 읽기 프로그램에 초점이 갔다 온 것이 전해지지 않는다. */
const HOLD_MS = 100;

/** 지금 초점을 잠깐 받은 줄이나 문단. */
let held: HTMLElement | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

/**
 * 본문을 눌러서 받은 초점인지. 키도 창에서 들어, 가져가도 읽는 사람에게는 그대로다. `main`은 누르기로만 초점을
 * 받는다. Tab으로 스크롤 영역에 둔 초점은 읽는 사람이 둔 것이다.
 */
const isPressedText = (focused: Element) =>
  focused.matches('main') ||
  (focused.matches('[data-reading-scroller]') && focusedByPress(focused));

/**
 * 화면 읽기 프로그램이 `find`가 주는 줄이나 문단부터 읽게 한다(#212). 초점을 잠깐 주었다가 거둔다. 초점이 막대나
 * 서랍처럼 본문이 아닌 곳에 있으면 가져가지 않는다. `find`가 `'later'`를 주면 다음 프레임에 다시 묻는다. 돌려준
 * 함수를 부르면 그만둔다.
 *
 * NVDA의 읽는 곳은 초점을 받은 요소로 옮겨 가고, 초점을 거두어도 그대로다. 선택이나 주소의 `#`은 따라오지
 * 않는다. 줄에 그대로 두면 화면을 새로 그릴 때 초점을 잃는다. `main`에 돌려주면 책 제목으로 가 버린다(#216).
 */
export function readFrom(find: () => HTMLElement | null | undefined | 'later'): () => void {
  let frame = 0;
  const look = () => {
    const focused = document.activeElement!;
    if (focused !== document.body && focused !== held && !isPressedText(focused)) return;
    const line = find();
    if (line === 'later') frame = requestAnimationFrame(look);
    else if (line) hold(line);
  };
  // 사라진 단추의 초점을 본문으로 옮기는 일이 먼저 끝나게 한다.
  frame = requestAnimationFrame(look);
  return () => cancelAnimationFrame(frame);
}

/** 초점을 받은 줄의 앞뒤에 둔 빈 요소. */
let edges: HTMLElement[] = [];

/**
 * `line`의 처음과 끝에서 NVDA의 줄이 나뉘게 한다. NVDA의 "한 줄의 최대 문자 수"를 바꾼 사람에게는 앱이 나눈 줄과
 * NVDA의 줄이 다르다. NVDA는 초점을 받은 `line`만 읽고, ↑와 ↓에는 자기 줄로 옮긴다. 그대로 두면 첫 ↑는 그 줄의
 * 앞부분을, 첫 ↓는 뒷부분을 건너뛴다.
 *
 * NVDA는 `display`가 `inline`이 아닌 요소를 따로 떨어진 블록으로 보고 그 앞뒤에서 줄을 나눈다. `display: contents`는
 * 배치를 바꾸지 않는다. `line`을 감싸지 않는 까닭은 줄을 옮기면 찾은 글의 표시와 고른 글의 `Range`가 비기
 * 때문이다. 모든 줄에 하지 않는 까닭은 NVDA의 문단 옮기기(Ctrl+↓)가 블록마다 멈추기 때문이다.
 */
function splitAround(line: HTMLElement) {
  for (const edge of edges) edge.remove();
  const paragraph = line.closest('[data-p]')!;
  const range = document.createRange();
  range.selectNodeContents(paragraph);
  range.setEndBefore(line);
  const before = range.toString();
  range.selectNodeContents(paragraph);
  range.setStartAfter(line);
  const after = range.toString();
  // 문단의 처음과 끝, 파일에서 줄을 바꾼 곳은 언제나 NVDA의 줄이 나뉘는 곳이다.
  const splitsBefore = before !== '' && !before.endsWith('\n');
  const splitsAfter = after !== '' && !line.textContent.endsWith('\n');
  edges = [];
  if (splitsBefore) line.before(newEdge());
  if (splitsAfter) line.after(newEdge());
}

function newEdge(): HTMLElement {
  const edge = document.createElement('span');
  // 접근성 트리에 나오게 한다(Article.svelte).
  edge.ariaAtomic = 'false';
  edge.style.display = 'contents';
  edges.push(edge);
  return edge;
}

function hold(line: HTMLElement) {
  release();
  splitAround(line);
  held = line;
  line.tabIndex = -1;
  focusAside(line);
  timer = setTimeout(release, HOLD_MS);
  // 독자가 먼저 움직이면 초점을 주지 않았을 때와 같게 한다. 브라우저가 그 키나 누르기를 처리하기 전에 거둔다.
  addEventListener('keydown', releaseOnKey, true);
  addEventListener('pointerdown', release, true);
}

function release() {
  if (!held) return;
  const line = held;
  held = null;
  clearTimeout(timer);
  removeEventListener('keydown', releaseOnKey, true);
  removeEventListener('pointerdown', release, true);
  const kept = document.activeElement === line;
  if (kept) line.blur();
  line.removeAttribute('tabindex');
  if (!kept) return;
  // 다음 Tab이 시작할 자리는 `tab-start.ts`가 되살린다.
  const { body } = document;
  body.tabIndex = -1;
  focusAside(body);
  body.removeAttribute('tabindex');
}

function releaseOnKey(event: KeyboardEvent) {
  release();
  // App이 이 키를 볼 때는 문단이 아직 초점을 갖고 있었다.
  restoreTabStart(event);
}
