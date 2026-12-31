<!-- 읽기 화면(docs/DESIGN.md 7.1·7.2절). -->
<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fly } from 'svelte/transition';
  import { appTakeReaderGuide } from '../ipc/commands';
  import { markPage } from '../perf';
  import {
    editsText,
    moveKey,
    resultKey,
    shortcut,
    turnKey,
    winsOverControl,
    yieldsToControl,
  } from '../reader/keys';
  import { ClickTurns, EDGE, TopExit, WheelTurns } from '../reader/pointer';
  import { OpenBook } from '../reader/book.svelte';
  import { setFound } from '../reader/found';
  import { catchUpFonts, onFontsArrive } from '../reader/late-fonts';
  import { readingLineAt } from '../reader/places';
  import { readFrom } from '../reader/reading-cursor';
  import { dropFocusAt } from '../reader/tab-start';
  import {
    defaultTypo,
    margins,
    mustCover,
    singleColumn,
    sizeRange,
    spreadFor,
    textBox,
    toastOverflow,
    type Direction,
    type Typo,
  } from '../reader/layout';
  import { fonts } from '../state/fonts.svelte';
  import { fullscreen } from '../state/fullscreen.svelte';
  import { keys } from '../state/keys.svelte';
  import { library } from '../state/library.svelte';
  import { settings } from '../state/settings.svelte';
  import { activeTheme } from '../state/theme.svelte';
  import { view } from '../state/view.svelte';
  import { text } from '../strings/ko';
  import BookSection from './BookSection.svelte';
  import CandidateDialog from './CandidateDialog.svelte';
  import type { EncodingPreview } from '../ipc/types/EncodingPreview';
  import type { SeekTo } from '../ipc/types/SeekTo';
  import type { SegmentAt } from '../ipc/types/SegmentAt';
  import ContentsDrawer, { type DrawerTab } from './ContentsDrawer.svelte';
  import EncodingBand from './EncodingBand.svelte';
  import EncodingDialog from './EncodingDialog.svelte';
  import Icon from './Icon.svelte';
  import NextFileAhead from './NextFileAhead.svelte';
  import NextFileCard from './NextFileCard.svelte';
  import PageView from './PageView.svelte';
  import ProgressLine from './ProgressLine.svelte';
  import ReaderGuide from './ReaderGuide.svelte';
  import ScrollView from './ScrollView.svelte';
  import SettingsSheet from './SettingsSheet.svelte';
  import ToastBar from './ToastBar.svelte';
  import Toolbar from './Toolbar.svelte';
  import ToolbarButton from './ToolbarButton.svelte';

  interface Props {
    bookId: number;
    /** 다시 연 것이면 앞의 세션. */
    resume: number | null;
    /** 작은 창이라 옆 패널이 늘 본문을 덮는지. */
    covering: boolean;
    /** 열린 패널이 본문을 덮고 있는지. */
    bodyCovered: boolean;
  }

  let { bookId, resume, covering, bodyCovered = $bindable() }: Props = $props();

  /** 옆 패널의 너비(px). 설정 시트의 것은 SettingsSheet가 정한 값이다. */
  const panelWidths = { toc: 360, settings: 380 };
  type Panel = keyof typeof panelWidths;
  /** 켰을 때 쪽을 미는 시간(docs/DESIGN.md 11.3절). */
  const TURN_MS = 120;
  /** 막대 밖에서 포인터가 이만큼 멈추면 막대가 숨는다. */
  const IDLE_MS = 3000;

  let width = $state(0);
  let height = $state(0);
  let content = $state<PageView | ScrollView>();
  let toastHeight = $state(0);
  let frame: HTMLElement;
  let main: HTMLElement;
  let bar = $state<HTMLElement>();

  let barOpen = $state(false);
  let barHeight = $state(52);
  let panel = $state<Panel | null>(null);
  /** 패널을 열 때의 글자 모양. 시트에서 글자를 키우는 동안 본문이 갑자기 덮이지 않게 한다. */
  let panelTypo = $state.raw(defaultTypo);
  /** 목차 서랍에서 고른 탭. */
  let tab = $state<DrawerTab>('toc');
  let drawer = $state<ContentsDrawer>();
  /** 서랍을 닫고 본문으로 가는 중이다. 서랍이 연 단추에 초점을 돌려주지 않게 한다. */
  let toBody = false;
  /** 화면 읽기 프로그램에 알릴 말. */
  let notice = $state('');
  let guide = $state(false);
  /** 포인터의 높이(창 위쪽부터 px). 창 밖이면 `null`이다. */
  let pointerY = $state<number | null>(null);
  let focusInBar = $state(false);
  /** 포인터를 움직인 횟수. 바뀌면 막대를 숨길 때까지를 다시 잰다. */
  let pointerMoves = $state(0);

  /**
   * 왔지만 아직 알리지 않은 글꼴에 자리를 맞춘 본문. 지금 자리를 묻거나 저장할 때는 `content` 대신 이것을 쓴다.
   * 맞추기 전에 물으면 글이 다시 놓이며 밀려온 다른 글을 읽던 자리로 안다(#177).
   */
  function settledContent() {
    catchUpFonts();
    return content;
  }

  // 어느 길로 나가든 아직 알리지 않은 위치를 먼저 저장한다.
  view.beforeLeave(() => {
    settledContent()?.leave();
    book.keepEnd();
    view.lastBook = book.id;
  });

  const book: OpenBook = untrack(
    () =>
      new OpenBook({
        book: bookId,
        resume,
        reopen: view.reopen,
        leave: view.showLibrary,
        screen: {
          shows: (at, whole) => settledContent()?.shows(at, whole) ?? false,
          top: () => settledContent()?.top() ?? null,
          segments: () => settledContent()?.shownSegments() ?? [],
        },
        flush: () => settledContent()?.leave(),
        paged: () => mode === 'page',
      }),
  );
  onDestroy(() => book.close());
  $effect(() => {
    if (content) markPage();
  });
  setFound(() => book.found);

  const typo = $derived<Typo>(settings.current ?? defaultTypo);
  const mode = $derived(settings.current?.['reader.mode'] ?? 'page');
  /** 패널이 본문을 덮는지. 비킨 본문이 너무 좁아지면 덮는다(docs/DESIGN.md 6.1절). */
  const covered = $derived(
    panel !== null && (covering || mustCover(width, panelWidths[panel], panelTypo)),
  );
  /** 옆 패널이 차지해 본문이 비키는 너비. */
  const inset = $derived({
    left: panel === 'toc' && !covered ? panelWidths.toc : 0,
    right: panel === 'settings' && !covered ? panelWidths.settings : 0,
  });
  /** 패널이 열려 있거나 스크롤 모드면 한 단으로 본다. */
  const spread = $derived(
    panel !== null || mode === 'scroll'
      ? singleColumn
      : spreadFor(width, typo, settings.current?.['reader.columns'] ?? 'auto'),
  );
  const box = $derived(
    textBox(
      {
        width: width - inset.left - inset.right,
        height: height - toastOverflow(toastHeight, typo),
      },
      typo,
      spread,
    ),
  );
  const margin = $derived(margins[typo['typo.margin']]);
  const line = $derived(typo['typo.size'] * typo['typo.line_height']);

  // 사용자 글꼴은 다 불러온 뒤에 바뀐다. 그때도 설정을 바꾼 것처럼 자리를 지킨다.
  const font = $derived(fonts.family(typo['typo.font']));
  const look = $derived({ ...typo, font });

  // 글을 다시 배치하면 알리지 않은 자리를 찾을 수 없다. 화면을 바꾸기 전에 알린다.
  $effect.pre(() => {
    void [box, look, line];
    untrack(() => content?.flush());
  });

  /** 페이지 모드에서 마지막 쪽을 넘겨 다음 파일 카드가 나왔다. 읽던 위치는 마지막 쪽 그대로다. */
  let passed = $state(false);
  const nextPage = $derived(passed && mode === 'page' ? book.next : null);
  let nextPlace = $state<HTMLElement>();
  /** 자리를 옮긴 횟수. 다음 파일을 묻는 동안 또 옮기면 카드를 띄우지 않는다. */
  let turns = 0;
  /** 키를 누르고 있어 이어서 온 넘기기다. */
  let held = false;

  $effect.pre(() => {
    void [mode, book.jumps];
    turns += 1;
    passed = false;
  });

  $effect.pre(() => {
    void mode;
    untrack(() => book.forgetEnd());
  });

  // 고른 결과가 카드에 가린 쪽에 있으면 화면을 옮기지 않는다. 그때도 본문을 보인다.
  $effect.pre(() => {
    if (!book.found) return;
    turns += 1;
    passed = false;
  });

  // 카드 쪽으로 넘겨도 읽는 자리는 마지막 쪽 그대로라 `book`은 모른다.
  $effect(() => {
    if (nextPage) untrack(() => book.forgetResumed());
  });

  // 카드의 단추에 있던 초점을 잃지 않게 한다.
  $effect(() => {
    if (!nextPage) return;
    return () =>
      void tick().then(() => {
        if (main && !nextPage && document.activeElement === document.body) focusBody();
      });
  });

  async function past() {
    if (mode === 'scroll') {
      if (!held) openNext();
      return;
    }
    const mine = turns;
    const next = await book.loadNext(() => void past());
    if (mine === turns) passed = next !== null;
  }

  function openNext() {
    if (book.next && !book.next.missing) view.openBook(book.next.book);
  }

  async function relocateNext(id: number) {
    if (await library.relocate(id)) await book.loadNext();
  }

  const chapterTitle = $derived(
    book.toc === 'pending' ? text('reader.pending') : book.chapterTitle,
  );
  const slide = $derived((axis: 'x' | 'y', from: number, duration: number) => ({
    [axis]: from,
    duration: prefersReducedMotion.current ? 0 : duration,
    opacity: 1,
  }));

  const turnMs = $derived(
    settings.current?.['reader.turn_animation'] && !prefersReducedMotion.current ? TURN_MS : 0,
  );

  $effect(() => {
    bodyCovered = covered;
    return () => (bodyCovered = false);
  });

  // 화면에 보이는 글이나 북마크가 바뀌면 단추를 켤지 다시 본다.
  $effect(() => {
    void [content, book.at, book.bookmarks.items, box, look, line];
    untrack(() => void book.bookmarks.check());
  });

  // 글꼴이 늦게 오면 쪽이 달라진다. 자리를 맞출 때마다 함께 보지 않으면 화면에 없는 북마크를 지운다.
  $effect(() => onFontsArrive(() => void book.bookmarks.check()));

  // 책이 처음 열리면 한 번 묻는다. 앱을 통틀어 한 번만 그렇다는 답이 온다.
  $effect(() => {
    if (!book.ready) return;
    let alive = true;
    // 답을 듣지 못하면 안내하지 않는다. 읽는 데는 지장이 없다.
    appTakeReaderGuide().then(
      (first) => (guide = alive && first && !barOpen),
      () => {},
    );
    return () => (alive = false);
  });

  // 멈춘 포인터 아래로 막대가 내려오면 pointerenter가 오지 않는다. 그래서 좌표로 본다.
  function pointerInBar(): boolean {
    if (pointerY === null) return false;
    const inside = pointerY - frame.getBoundingClientRect().top;
    return inside >= 0 && inside < barHeight;
  }

  $effect(() => {
    void pointerMoves;
    if (!barOpen || pointerInBar() || focusInBar || panel !== null) return;
    const timer = setTimeout(() => {
      // 대화 상자를 닫으면 초점이 막대의 단추로 돌아올 수 있다. 닫은 뒤에 다시 잰다.
      const dialog = document.querySelector('dialog[open]');
      if (dialog) dialog.addEventListener('close', () => (pointerMoves += 1), { once: true });
      else closeBar();
    }, IDLE_MS);
    return () => clearTimeout(timer);
  });

  function openBar() {
    barOpen = true;
    guide = false;
  }

  function closeBar() {
    const focused = bar?.contains(document.activeElement);
    barOpen = false;
    focusInBar = false;
    if (focused) focusBody();
  }

  /**
   * 초점을 본문으로 돌려준다. `main`에 초점을 주면 NVDA가 책 제목부터 읽으므로, 초점은 두지 않고 읽는 곳만
   * 옮긴다(#216). 키는 창에서 듣는다. 다음 파일 카드가 나와 있으면 Enter로 넘어가게 카드의 단추에 둔다.
   */
  function focusBody() {
    const button = nextPlace?.querySelector('button');
    if (button) return button.focus({ preventScroll: true });
    dropFocusAt(main);
    readHere();
  }

  let stopReading = () => {};
  onDestroy(() => stopReading());

  /** 화면 읽기 프로그램이 책 제목이 아니라 옮겨 온 자리나 보이는 첫 줄부터 읽게 한다. */
  function readHere() {
    stopReading();
    stopReading = readFrom(() => {
      // 문단이 초점을 갖고 있는 동안 위에 글이 붙으면 NVDA가 그 글로 간다.
      if (content && !content.settled()) return 'later';
      const view = settledContent();
      const lineOf = (at: SegmentAt | null | undefined) => {
        const article = at && main?.querySelector(`[data-seg="${at.segment.start}"]`);
        return article && readingLineAt(article, at);
      };
      const { target } = book;
      return (target && view?.shows(target, true) && lineOf(target)) || lineOf(view?.top());
    });
  }

  // 본문을 새로 그렸거나, 이미 보이는 검색 결과를 골라 본문은 그대로다.
  $effect(() => {
    void [content, book.found];
    untrack(readHere);
  });

  // 닫힌 패널에 초점이 있었으면 읽기 프로그램의 읽는 곳도 사라진다. 연 단추가 초점을 받으면 그대로 둔다.
  $effect(() => {
    if (panel === null) return;
    return () => void tick().then(() => main && panel === null && readHere());
  });

  async function closeGuide() {
    guide = false;
    await tick();
    focusBody();
  }

  function togglePanel(name: Panel, on: DrawerTab = 'toc') {
    if (name === 'toc' && !book.ready) return;
    const same = panel === name && (name !== 'toc' || tab === on);
    if (panel !== name) panelTypo = typo;
    toBody = false;
    panel = same ? null : name;
    tab = on;
    openBar();
  }

  /** 검색 탭을 열고 검색 칸으로 간다. 이미 열려 있으면 닫지 않는다. */
  function openSearch() {
    if (panel !== 'toc' || tab !== 'search') togglePanel('toc', 'search');
    void tick().then(() => drawer?.focusSearch());
  }

  async function closeDrawer(byMouse: boolean) {
    toBody = byMouse;
    panel = null;
    if (!byMouse) return;
    // 덮인 본문의 inert가 풀린 뒤에야 초점을 받는다.
    await tick();
    focusBody();
  }

  /** 다음이나 앞의 검색 결과로 간다. 찾은 것이 없으면 검색 탭을 연다. */
  function stepFound(direction: Direction) {
    const { search } = book;
    if (search.hits.length === 0) {
      openSearch();
      return;
    }
    search.step(direction);
    const [count, index] = [search.hits.length, search.picked! + 1];
    notice = text('search.position', {
      count: count.toLocaleString('ko'),
      index: index.toLocaleString('ko'),
    });
  }

  function pick(to: SeekTo, byMouse: boolean) {
    void book.go(to, { far: true });
    return leaveDrawer(byMouse);
  }

  function pickFound(index: number, byMouse: boolean) {
    book.search.pick(index);
    return leaveDrawer(byMouse);
  }

  /** 본문을 덮는 서랍은 고르면 닫고, 옆에 붙은 서랍은 이어서 고를 수 있게 둔다. */
  async function leaveDrawer(byMouse: boolean) {
    const covering = covered;
    if (covering) {
      toBody = true;
      panel = null;
      await tick();
      closeBar();
    }
    // 마우스로 골랐으면 바로 키로 넘길 수 있게 한다.
    if (covering || byMouse) focusBody();
  }

  /** 막대가 숨어 있어도 켜지고 꺼진 것이 보이게 막대를 부른다. */
  async function toggleBookmark() {
    if (!book.ready || covered || book.changing) return;
    openBar();
    notice = '';
    const done = await book.bookmarks.toggle();
    if (done) notice = text(`bookmark.${done}`);
  }

  /** 인코딩을 고르는 중이면 그 후보. */
  let previews = $state.raw<readonly EncodingPreview[] | null>(null);
  let previewing = false;

  async function askEncoding() {
    if (previewing || previews) return;
    previewing = true;
    try {
      previews = await book.previews();
    } catch (reason) {
      book.failed(reason, () => void askEncoding());
    } finally {
      previewing = false;
    }
  }

  async function pickEncoding(encoding: string | null) {
    previews = null;
    if (encoding === null) return;
    notice = '';
    const same = encoding === book.encoding;
    if ((await book.setEncoding(encoding)) && !same) notice = text('encoding.changed');
    await leaveBand();
  }

  /** 배너가 사라져 초점을 잃었으면 본문의 키가 되게 한다. */
  async function leaveBand() {
    await tick();
    // 바꾸는 동안 책을 떠났으면 본문이 없다.
    if (main && document.activeElement === document.body) focusBody();
  }

  function keepEncoding() {
    book.keepEncoding();
    void leaveBand();
  }

  async function goBack() {
    book.move('back');
    if (book.returns.length > 0) return;
    // 누른 단추가 사라져 초점을 잃었을 때만 본문으로 간다. 초점이 막대에 남아 있으면 막대는 숨지 않는다.
    await tick();
    if (document.activeElement !== document.body) return;
    focusInBar = false;
    focusBody();
  }

  /** 글을 끌어 고르는 중이거나 대화 상자가 떠 있으면 막대를 부르지 않는다. */
  const busy = (event: PointerEvent) =>
    event.buttons !== 0 || document.querySelector('dialog[open]') !== null;

  const topExit = new TopExit();

  function onpointermove(event: PointerEvent) {
    pointerY = event.clientY;
    topExit.move(event);
    if (barOpen) {
      pointerMoves += 1;
      return;
    }
    if (busy(event)) return;
    const inside = event.clientY - frame.getBoundingClientRect().top;
    if (event.clientY < EDGE || (inside >= 0 && inside < EDGE)) openBar();
  }

  function onpointerleave(event: PointerEvent) {
    pointerY = null;
    const upward = topExit.leave(event, window.innerWidth);
    if (upward && !barOpen && !busy(event)) openBar();
  }

  function oncontextmenu(event: MouseEvent) {
    // 고른 글이 있으면 복사할 수 있게 웹뷰의 메뉴를 둔다.
    if (!document.getSelection()?.isCollapsed) return;
    event.preventDefault();
    openBar();
  }

  /** 휠과 클릭으로 넘긴다. 굴리던 휠이나 이어 누른 클릭으로 다음 파일까지 열리지는 않는다. */
  function turn(direction: Direction, pages = 1) {
    turns += 1;
    if (nextPage) {
      if (direction === 'next') return;
      // 한 쪽은 카드에서 마지막 쪽으로 돌아오는 데 쓴다.
      passed = false;
      pages -= 1;
    }
    if (pages > 0) void content?.turn(direction, { pages });
  }

  /** 초점은 카드의 단추에 있는데 휠로 스크롤해 그 단추가 화면 밖에 있는지. */
  function isScrolledAway(target: EventTarget | null): boolean {
    if (mode !== 'scroll' || !(target instanceof Element)) return false;
    if (!target.closest('[data-next-file]')) return false;
    const { top, bottom } = target.getBoundingClientRect();
    const start = main.getBoundingClientRect().top + margin.top;
    return bottom <= start || top >= start + box.height;
  }

  const wheel = new WheelTurns();
  const clicks = new ClickTurns(() => mode === 'page' && !barOpen && panel === null, turn);
  onDestroy(() => clicks.cancel());

  function onwheel(event: WheelEvent) {
    // 스크롤 모드에서는 휠이 글을 스크롤한다.
    if (mode !== 'page') return;
    const turned = wheel.turn(event);
    if (turned) turn(turned.direction, turned.pages);
  }

  const toolbar = '[role="toolbar"]';

  /** 첫 단추가 아니라 막대에 초점을 둔다. 이어서 누른 Enter가 [서재]를 누르지 않고 막대를 닫는다. */
  async function enterBar() {
    openBar();
    await tick();
    bar?.querySelector<HTMLElement>(toolbar)?.focus();
  }

  function onkeydown(event: KeyboardEvent) {
    // 한글을 조합하는 중이거나 대화 상자가 떠 있으면 읽기 화면의 키가 아니다.
    if (event.isComposing || document.querySelector('dialog[open]')) return;
    // 누르고 있는 Ctrl+Space는 초점이 있는 단추만 누르지 못하게 막혀 있다(held-press.ts). 쪽은 이어서 넘긴다.
    if (event.defaultPrevented && !(event.repeat && winsOverControl(event))) return;
    // 보이지 않는 단추를 누르지 않게, 본문에서 누른 키로 듣는다.
    const away = isScrolledAway(event.target);
    if (away) focusBody();
    const target = away ? main : event.target;
    const command = shortcut(event);
    if (command) {
      event.preventDefault();
      if (command === 'larger') resize(1);
      else if (command === 'smaller') resize(-1);
      else if (event.repeat) return;
      else if (command === 'default_size') void settings.save({ 'typo.size': null });
      else if (command === 'library') view.showLibrary();
      else if (command === 'mode') changeMode();
      else if (command === 'search') openSearch();
      else if (command === 'bookmark') void toggleBookmark();
      else if (command === 'bookmarks') togglePanel('toc', 'bookmarks');
      else togglePanel(command);
      return;
    }
    const result = resultKey(event);
    if (result) {
      event.preventDefault();
      if (book.ready) stepFound(result);
      return;
    }
    const action = keys.current.actionOf(event);
    if (action === 'close') {
      // 패널은 스스로 닫는다. 안내, 막대, 전체 화면 순으로 하나씩 닫는다.
      if (panel !== null) return;
      if (guide) void closeGuide();
      else if (barOpen) closeBar();
      else if (fullscreen.on) fullscreen.toggle();
      return;
    }
    if (editsText(target, event)) return;
    const move = moveKey(event);
    // Home·End처럼 혼자 누르는 키는 초점이 있는 부품이 먼저 쓴다.
    const yields = yieldsToControl(target, event);
    if (move && !yields) {
      event.preventDefault();
      // 패널에 가린 본문을 모르는 사이에 옮기지 않는다.
      if (covered) return;
      turns += 1;
      if (move === 'back') void goBack();
      else {
        passed = false;
        book.move(move);
      }
      return;
    }
    if (action === 'open_bar') {
      const bars = target instanceof Element ? target.closest(toolbar) : null;
      // 막대의 단추에서 누른 Enter는 그 단추의 것이다. F2처럼 단추가 쓰지 않는 키는 막대를 닫는다.
      const onBar = bars !== null && (target === bars || !yields);
      if (!onBar && yields) return;
      event.preventDefault();
      if (event.repeat) return;
      if (!onBar) void enterBar();
      // Esc처럼 패널이 막대보다 먼저 닫힌다.
      else if (panel === null) closeBar();
      return;
    }
    const direction = turnKey(event);
    /** 화면에 보이지 않는 "이어 읽기"에 초점이 있는지(NextFileAhead). */
    const ahead = target instanceof Element && target.matches('[data-next-ahead]');
    // 카드와 배너의 단추는 Shift+Space로도 눌린다. 이전 쪽 키는 단추에 주지 않고 본문으로 돌아가게 한다.
    const leaving =
      direction === 'prev' &&
      target instanceof Element &&
      (ahead || target.closest('[data-next-file], [data-suspect]') !== null);
    // Ctrl+Space처럼 단추도 누르는 키가 덮은 패널의 단추를 누르지 않게 한다.
    if (direction && covered && winsOverControl(event)) event.preventDefault();
    if (!direction || !content || covered) return;
    if (!leaving && yields) return;
    event.preventDefault();
    turns += 1;
    held = event.repeat;
    if (!nextPage) {
      void content.turn(direction, { held });
      // 초점이 화면 밖의 단추에 남으면 읽다가 누른 Space가 그 단추를 누른다.
      if (leaving || ahead) focusBody();
    } else if (direction === 'prev') passed = false;
    else if (!held) openNext();
  }

  function resize(step: number) {
    const size = typo['typo.size'] + step;
    if (size < sizeRange.min || size > sizeRange.max) return;
    void settings.save({ 'typo.size': size });
  }

  function changeMode() {
    settledContent()?.leave();
    const change = { 'reader.mode': mode === 'page' ? 'scroll' : 'page' } as const;
    // 저장을 기다리지 않고 바로 바꾼다.
    settings.preview(change);
    void settings.save(change);
  }
</script>

<svelte:window {onkeydown} {onpointermove} />
<svelte:document {onpointerleave} />

<!-- 띠가 나타나기 전부터 있어야 화면 읽기 프로그램이 새 띠를 읽는다. -->
<div class="suspect" data-theme={activeTheme.base} role="status" data-suspect inert={covered}>
  {#if book.suspect}
    <EncodingBand onchange={() => void askEncoding()} onkeep={keepEncoding} />
  {/if}
</div>

<!-- 초점 순서가 막대, 패널, 본문이다(docs/DESIGN.md 11.1절). 막대와 덮는 패널은 본문 위에 겹쳐 뜬다. -->
<div class="reader" bind:this={frame} bind:clientWidth={width} bind:clientHeight={height}>
  {#if barOpen}
    <div
      class="bar"
      data-theme={activeTheme.base}
      bind:this={bar}
      bind:offsetHeight={barHeight}
      inert={covered}
      transition:fly={slide('y', -52, 120)}
      onfocusin={({ target }) => (focusInBar = (target as Element).matches(':focus-visible'))}
      onfocusout={() => (focusInBar = false)}
    >
      <Toolbar label={text('reader.toolbar')}>
        <ToolbarButton
          label={text('reader.back')}
          shortcut="library"
          showLabel
          onclick={view.showLibrary}
        >
          {#snippet icon()}<Icon name="back" size={20} />{/snippet}
        </ToolbarButton>
        {#if book.returns.length > 0}
          <ToolbarButton
            label={text('reader.return')}
            shortcut="back"
            showLabel
            onclick={() => void goBack()}
          >
            {#snippet icon()}<Icon name="return" size={20} />{/snippet}
          </ToolbarButton>
        {/if}
        <p class="title">
          {#if book.ready}
            <span>{book.ready.title}</span>
            {#if chapterTitle !== null}
              <span class="chapter">{text('reader.separator')}{chapterTitle}</span>
            {/if}
          {/if}
        </p>
        {#if book.ready}
          <ToolbarButton
            label={text('reader.toc')}
            shortcut="toc"
            open={panel === 'toc' && tab === 'toc'}
            onclick={() => togglePanel('toc')}
          >
            {#snippet icon()}<Icon name="toc" size={20} />{/snippet}
          </ToolbarButton>
          <ToolbarButton
            label={text('search.tab')}
            shortcut="search"
            open={panel === 'toc' && tab === 'search'}
            onclick={() => togglePanel('toc', 'search')}
          >
            {#snippet icon()}<Icon name="search" size={20} />{/snippet}
          </ToolbarButton>
          <ToolbarButton
            label={text('reader.bookmark')}
            shortcut="bookmark"
            pressed={book.bookmarks.visible !== null}
            onclick={() => void toggleBookmark()}
          >
            {#snippet icon()}<Icon name="bookmark" size={20} />{/snippet}
          </ToolbarButton>
        {/if}
        <ToolbarButton
          label={text('settings.open')}
          shortcut="settings"
          open={panel === 'settings'}
          onclick={() => togglePanel('settings')}
        >
          {#snippet icon()}<Icon name="settings" size={20} />{/snippet}
        </ToolbarButton>
        <ToolbarButton
          label={text(fullscreen.on ? 'reader.fullscreen.off' : 'reader.fullscreen.on')}
          shortcut="fullscreen"
          onclick={fullscreen.toggle}
        >
          {#snippet icon()}<Icon name="full" size={20} />{/snippet}
        </ToolbarButton>
      </Toolbar>
    </div>
  {/if}
  {#if covered}<div class="scrim"></div>{/if}
  {#if panel === 'toc' && book.ready}
    <div class="side left" style:top="{barHeight}px" in:fly={slide('x', -panelWidths.toc, 160)}>
      <ContentsDrawer
        bind:this={drawer}
        title={book.ready.title}
        toc={book.toc}
        current={book.chapter}
        search={book.search}
        bookmarks={book.bookmarks.items}
        byte={book.byte}
        bind:tab
        width={panelWidths.toc}
        covering={covered}
        onpick={(to, byMouse) => void pick(to, byMouse)}
        onfound={(index, byMouse) => void pickFound(index, byMouse)}
        onremove={(bookmark) => book.bookmarks.remove(bookmark)}
        onclose={(byMouse) => void closeDrawer(byMouse)}
        returnsFocus={() => !toBody}
      />
    </div>
  {:else if panel === 'settings'}
    <div
      class="side right"
      style:top="{barHeight}px"
      in:fly={slide('x', panelWidths.settings, 160)}
    >
      {#snippet bookSection()}
        <BookSection
          encoding={book.encoding}
          unwrap={book.unwrap}
          onencoding={() => void askEncoding()}
          onunwrap={(unwrap) => book.setUnwrap(unwrap)}
        />
      {/snippet}
      <SettingsSheet
        covering={covered}
        book={book.ready ? bookSection : undefined}
        onclose={() => (panel = null)}
      />
    </div>
  {/if}
  <!-- 본문을 누르면 초점을 받는다. 막대를 닫은 뒤의 Tab도 여기서 시작한다. -->
  <main
    bind:this={main}
    tabindex="-1"
    inert={covered}
    style:left="{inset.left}px"
    style:right="{inset.right}px"
    {oncontextmenu}
    {onwheel}
  >
    <!-- 클릭으로 하는 일은 키로도 된다. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div
      class="text"
      onmousedown={(event) => clicks.mousedown(event)}
      onclick={(event) => clicks.click(event, main.getBoundingClientRect())}
      style:padding-top="{margin.top}px"
      style:font-family={font}
      style:font-size="{typo['typo.size']}px"
      style:line-height="{line}px"
      style:text-align={typo['typo.align']}
      style:--indent={typo['typo.indent'] ? '1em' : '0'}
      style:--paragraph-gap="{typo['typo.paragraph_spacing']}em"
    >
      {#if book.ready && book.at && height > 0}
        {const Content = $derived(mode === 'page' ? PageView : ScrollView)}
        <h1>{book.ready.title}</h1>
        {#snippet tail()}
          {#if book.next}
            {const { book: next } = $derived(book.next)}
            {#if mode === 'page'}
              <NextFileAhead
                next={book.next}
                onopen={openNext}
                onrelocate={() => void relocateNext(next)}
              />
            {:else}
              <NextFileCard
                next={book.next}
                width={box.width}
                onopen={openNext}
                onrelocate={() => relocateNext(next)}
              />
            {/if}
          {/if}
        {/snippet}
        {#key `${book.jumps} ${book.refits}`}
          <!-- 카드 쪽이 나와도 본문은 그 자리에 두어 돌아오면 그대로 보인다. -->
          <div class={['content', { passed: nextPage }]} inert={!!nextPage}>
            <Content
              bind:this={content}
              start={book.at}
              landing={book.landing}
              {box}
              {spread}
              {line}
              typo={look}
              slide={turnMs}
              label={text('reader.body')}
              load={(from, direction) => book.segment(from, direction)}
              onmove={(at, byReader) => {
                // 다음 파일을 다시 묻는 동안 카드가 없을 때 쪽을 옮기면, 답이 와도 책 중간에 띄우지 않는다.
                if (byReader) passed = false;
                book.moved(at, byReader);
              }}
              onseen={(end, byReader) => book.seen(end, byReader)}
              onend={() => void (mode === 'page' ? book.prepareNext() : book.loadNext())}
              onpast={() => void past()}
              tail={book.next && !nextPage ? tail : undefined}
              onerror={(reason, retry) => book.failed(reason, retry)}
            />
          </div>
        {/key}
      {:else if !book.candidates}
        <p class="opening" role="status">{text('reader.opening')}</p>
      {/if}
    </div>
    {#if nextPage}
      <div
        class="next"
        role="presentation"
        bind:this={nextPlace}
        onmousedown={(event) => clicks.mousedown(event)}
        onclick={(event) => clicks.click(event, main.getBoundingClientRect())}
        style:height="{margin.top + box.height}px"
        style:padding-top="{margin.top}px"
      >
        <NextFileCard
          next={nextPage}
          width={box.width}
          page
          onopen={openNext}
          onrelocate={() => relocateNext(nextPage.book)}
        />
      </div>
    {/if}
    <!-- 토스트가 같은 자리에 뜬다. -->
    {#if book.ready && toastHeight === 0}
      <ProgressLine chapter={chapterTitle} progress={book.progress} margin={margin.bottom} />
    {/if}
    <ToastBar bind:height={toastHeight} onlost={focusBody} />
    <div class="notice" role="status">{notice}</div>
    {#if guide}<ReaderGuide onclose={() => void closeGuide()} />{/if}
  </main>
</div>

{#if book.candidates}
  <CandidateDialog
    candidates={book.candidates}
    picked={book.picked}
    onpick={(pick) => book.choose(pick)}
    oncancel={view.showLibrary}
  />
{/if}
{#if previews}
  <EncodingDialog
    {previews}
    current={book.encoding}
    onclose={(encoding) => void pickEncoding(encoding)}
  />
{/if}

<style>
  /* 본문은 창 안에 들어맞아야 한다. 알림 띠가 뜨면 그만큼 줄어든다. */
  :global(#app:has(> .reader)) {
    height: 100vh;
  }

  .reader {
    position: relative;
    overflow: hidden;
    min-height: 0;
    flex: 1;
  }

  .suspect {
    color: var(--fg);
  }

  .bar {
    position: absolute;
    z-index: 2;
    top: 0;
    right: 0;
    left: 0;
  }

  .title {
    display: flex;
    min-width: 0;
    flex: 1;
    justify-content: center;
    margin: 0 var(--space-8);
    white-space: pre;
  }

  .title span {
    overflow: hidden;
    min-width: 0;
    text-overflow: ellipsis;
  }

  /* 장 이름이 길어도 책 제목이 절반까지는 보인다. */
  .title span:first-child {
    max-width: 50%;
    flex: none;
  }

  .title .chapter {
    color: var(--muted);
  }

  /* 함께 못 쓰게 된 막대와 띠도 가린다. */
  .scrim {
    position: fixed;
    z-index: 3;
    inset: 0;
    background: var(--scrim);
  }

  .side {
    position: absolute;
    z-index: 4;
    bottom: 0;
  }

  .left {
    left: 0;
  }

  .right {
    right: 0;
  }

  .side > :global(aside) {
    position: static;
    height: 100%;
    min-height: 0;
    max-height: none;
  }

  main {
    position: absolute;
    top: 0;
    bottom: 0;
    overflow: hidden;
  }

  /* 본문을 눌러 받은 초점이라 표시하지 않는다. */
  main:focus {
    outline: none;
  }

  .text {
    display: flex;
    box-sizing: border-box;
    height: 100%;
    flex-direction: column;
    align-items: center;
    line-break: strict;
    overflow-wrap: anywhere;
    word-break: normal;
  }

  .content {
    display: contents;
  }

  /* 페이지 모드의 글은 보임을 직접 적어 두어 물려받지 않는다. */
  .passed,
  .passed :global(article) {
    visibility: hidden;
  }

  .next {
    position: absolute;
    overflow: hidden auto;
    box-sizing: border-box;
    top: 0;
    width: 100%;
  }

  /* 막대가 숨어 있어도 화면 읽기 프로그램이 책 제목을 읽는다. */
  h1,
  .notice {
    position: absolute;
    overflow: hidden;
    width: 1px;
    height: 1px;
    margin: 0;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* 보통은 바로 열린다. 늦을 때만 보여 깜박이지 않게 한다. */
  .opening {
    margin: auto;
    animation: late 0s 400ms backwards;
    color: var(--muted);
    font: var(--ui-lg) var(--font-ui);
  }

  @keyframes late {
    from {
      visibility: hidden;
    }
  }
</style>
