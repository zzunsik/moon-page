<!--
  페이지 모드(docs/architecture.md 4.2절). 앞뒤 조각을 틀 밖에 미리 배치해 두고, 조각을 넘길 때는 보이는
  것만 바꾼다. 화면 읽기 프로그램은 틀 밖의 글도 이어서 읽는다.
-->
<script lang="ts">
  import { onDestroy, onMount, tick, untrack, type Snippet } from 'svelte';
  import type { Segment } from '../ipc/types/Segment';
  import type { SegmentAt } from '../ipc/types/SegmentAt';
  import {
    pageAt,
    pageCount,
    turn as turnPage,
    type Direction,
    type Size,
    type Spread,
    type TurnOptions,
  } from '../reader/layout';
  import { getFound } from '../reader/found';
  import { catchUpFonts, onFontsArrive } from '../reader/late-fonts';
  import { keepDragInPage } from '../reader/margin-drag';
  import { firstPlace, lastRect, rectAt, type Place } from '../reader/places';
  import {
    charsIn,
    FEW_LINES,
    lineCount,
    loadBefore,
    pauseAfter,
    ReadingPace,
    SPARE_CHARS,
    withinLimit,
  } from '../reader/reading-pace';
  import Article from './Article.svelte';

  interface Props {
    start: SegmentAt;
    /** `end`면 `start`가 화면 끝에 오게 편다. */
    landing: 'start' | 'end';
    box: Size;
    spread: Spread;
    /** 바뀌면 글을 다시 배치한 것이다. */
    typo: unknown;
    /** 넘길 때 미는 시간(ms). 0이면 바로 바꾼다. */
    slide: number;
    load: (from: number, direction: Direction) => Promise<Segment | null>;
    /** `byReader`가 거짓이면 끝으로 온 쪽의 첫 글자를 알린 것이다. 독자는 아직 움직이지 않았다. */
    onmove: (at: SegmentAt, byReader: boolean) => void;
    /**
     * 화면에 마지막 글자까지 보이는 조각의 끝. 뒤에 글이 더 있는 것을 알면 `null`이다. `byReader`는 독자가
     * 넘겨서 온 것이다.
     */
    onseen: (end: number | null, byReader: boolean) => void;
    /** 책의 마지막 조각을 폈다. */
    onend: () => void;
    /** 책의 마지막 쪽에서 다음으로 넘겼다. */
    onpast: () => void;
    /** 책의 끝에 이어 화면 읽기 프로그램에만 읽힐 것. */
    tail?: Snippet;
    onerror: (reason: unknown, retry: () => void) => void;
  }

  let {
    start,
    landing,
    box,
    spread,
    typo,
    slide,
    load,
    onmove,
    onseen,
    onend,
    onpast,
    tail,
    onerror,
  }: Props = $props();

  // 받은 조각이 없으면 책의 끝이라 `null`, 아직 받지 못했으면 `undefined`다.
  type Around = Partial<Record<Direction, Segment | null>>;

  let current = $state.raw(untrack(() => start.segment));
  let around = $state.raw<Around>({});
  /** 화면 읽기 프로그램으로 빠르게 지나와 아직 빼지 않은 조각. `around.prev`보다 앞의 것이다. */
  let behind = $state.raw<Segment[]>([]);
  /** 그동안 빼지 않은, `around.next`보다 뒤의 조각. */
  let ahead = $state.raw<Segment[]>([]);
  /** 앞 조각 가운데 마지막 열 문단만이 아니라 모두 읽히는 것. 빠르게 지나온 것이다. */
  let whole = $state.raw<ReadonlySet<Segment>>(new Set());
  let clearing: ReturnType<typeof setTimeout> | undefined;
  const pace = new ReadingPace();
  /** 거슬러 읽는 동안 앞의 조각을 모아 받는 중이다. */
  let gathering = false;
  /** 책의 처음에 닿았으면 첫 조각의 자리. */
  let bookStart: number | null = null;
  /** 밀려 나가는 동안만 보이는 앞의 조각. */
  let leaving = $state.raw<Segment | null>(null);
  /** `leaving`을 밀어내는 움직임. */
  let pushing: Animation | null = null;
  let page = $state(0);
  /** 창이나 글자 크기가 바뀌어도 보여야 하는 글자. 독자가 넘기거나 검색 결과를 고를 때만 바뀐다. */
  let anchor: Place = untrack(() => ({ para: start.para, ch: start.ch }));
  /** 마지막으로 알린 자리. */
  let reported = untrack(() => start);
  let loading: Partial<Record<Direction, Promise<void>>> = {};
  /** 아직 넘기지 못한 쪽 수. 다음 조각을 기다리는 동안에만 남는다. */
  let rest = 0;
  /** `rest`를 넘길 방향. */
  let heading: Direction = 'next';
  /** 넘기기를 부른 횟수. 조각을 기다리는 동안 또 넘기면 남은 쪽은 나중에 부른 것이 넘긴다. */
  let turns = 0;
  /** 화면 읽기 프로그램이 읽는 곳을 한 번이라도 따라갔는지. */
  let followed = $state(false);
  let alive = true;
  let view: HTMLElement;

  const shown: Segment[] = $derived(
    [...behind, around.prev, current, around.next, ...ahead].filter((each) => !!each),
  );

  /** 뒤에 글이 더 없는 조각인지. */
  const atLast = $derived(around.next === null);
  $effect(() => {
    if (atLast) untrack(onend);
  });

  /** 한 쪽 넘길 때 옮기는 너비. */
  const step = $derived(box.width + spread.gap);

  const articleOf = ({ start }: Segment) =>
    view.querySelector<HTMLElement>(`[data-seg="${start}"]`)!;
  const pagesOf = (article: HTMLElement) => pageCount(article.scrollWidth, box.width, spread);

  /** 글자가 있는 쪽. 글과 함께 움직이므로 미는 중에 재도 같다. */
  const pageOf = (article: HTMLElement, rect: DOMRect) =>
    pageAt(rect.left - article.getBoundingClientRect().left, box.width, spread);

  /** `anchor`가 있는 쪽을 편다. */
  function settle() {
    stopSliding();
    const article = articleOf(current);
    const rect = rectAt(article, anchor);
    if (rect) page = Math.min(pageOf(article, rect), pagesOf(article) - 1);
    look(false);
  }

  /** 편 쪽에 조각의 마지막 글자까지 보이는지 알린다. */
  function look(byReader: boolean) {
    const article = articleOf(current);
    const rect = around.next ? null : lastRect(article);
    onseen(rect && pageOf(article, rect) <= page ? current.end : null, byReader);
  }

  $effect(() => {
    void [box.width, box.height, spread, typo];
    untrack(settle);
  });

  /** 화면에 보이지 않는 `tail`. */
  let after = $state<HTMLElement>();
  /** `after`에 초점이 왔을 때 보이던 글. */
  let shownThen = '';

  /** 편 쪽과 다음 쪽의 첫 글자. 쪽 번호가 같아도 글을 다시 배치하면 달라진다. */
  function shownText(): string {
    const article = articleOf(current);
    const first = (at: number) =>
      firstPlace(
        article,
        (rect) => pageOf(article, rect) < at,
        (rect) => pageOf(article, rect) > at,
      )?.place;
    return JSON.stringify([current.start, first(page), first(page + 1)]);
  }

  // 보이지 않는 단추에 초점이 남으면, 쪽을 옮겨 읽다가 누른 Space가 그 단추를 누른다. 읽기 프로그램이 단추를
  // 읽는 동안에는 쪽이 그대로라 초점을 두고, 다른 글이 보일 때만 놓는다. 앞 장으로 가서 단추가 사라졌을 때와
  // 같다(#204).
  $effect(() => {
    void [current, page, box.width, box.height, spread, typo];
    untrack(() => {
      const focused = document.activeElement;
      if (after?.contains(focused) && shownText() !== shownThen) (focused as HTMLElement).blur();
    });
  });

  function fetchSide(direction: Direction): Promise<void> {
    const from = current;
    const mine = loading;
    return (mine[direction] ??= load(direction === 'next' ? from.end : from.start, direction)
      .then((segment) => {
        if (alive && from === current) around = { ...around, [direction]: segment };
      })
      .finally(() => delete mine[direction]));
  }

  /** 다음 조각부터 미리 받는다. 넘긴 화면이 그려진 뒤에 시작한다. */
  function prefetch() {
    const from = current;
    requestAnimationFrame(() =>
      setTimeout(async () => {
        for (const direction of ['next', 'prev'] as const) {
          if (!alive || from !== current) return;
          // 실패하면 그쪽으로 넘길 때 다시 받고, 그때 알린다.
          if (direction === 'prev' && gathering) continue;
          if (around[direction] === undefined) await fetchSide(direction).catch(() => {});
        }
      }),
    );
  }

  $effect(() => untrack(prefetch));
  // 끝으로 왔으면 그 쪽의 첫 글자를 읽는 자리로 삼는다.
  $effect(() => {
    if (untrack(() => landing) === 'end')
      untrack(() => void tick().then(() => alive && report(false)));
  });
  // 글꼴이 늦게 오면 쪽이 달라진다.
  onMount(() => onFontsArrive(settle));
  onMount(() => keepDragInPage(view, () => ({ article: articleOf(current), spread })));
  onDestroy(() => {
    alive = false;
    clearTimeout(clearing);
  });

  /** 밀던 것을 멈추고 넘긴 쪽을 바로 보인다. */
  function stopSliding() {
    leaving = null;
    for (const animation of view.getAnimations({ subtree: true })) animation.cancel();
  }

  /** 앞서 보던 쪽을 밀어내고 지금 쪽을 밀어 넣는다. 조각을 넘었으면 두 조각이 함께 움직인다. */
  function slideFrom(before: Segment, beforePage: number, direction: Direction) {
    const move = direction === 'next' ? -step : step;
    const push = (segment: Segment, from: number) =>
      articleOf(segment).animate(
        [from, from + move].map((x) => ({ transform: `translateX(${x}px)` })),
        { duration: slide, easing: 'ease-out' },
      );
    push(current, -page * step - move);
    if (before === current) return;
    leaving = before;
    const pushed = push(before, -beforePage * step);
    pushing = pushed;
    // 끝난 직후에 또 넘기면 앞선 움직임의 알림이 새로 밀기 시작한 뒤에 온다. 넘기기 하나가 조각을 기다리며
    // 두 번 밀기도 하므로 `turns`로는 가르지 못한다.
    pushed.onfinish = () => {
      if (pushed === pushing) leaving = null;
    };
  }

  /**
   * 넘긴다. 다음 조각을 기다리는 동안 같은 쪽으로 또 넘기면 그만큼 더 넘기고, 반대로 넘기면 기다리던 것은
   * 그만둔다.
   */
  export function turn(direction: Direction, { pages = 1, held = false }: TurnOptions = {}): void {
    const waiting = rest > 0 && heading === direction;
    // 누르고 있는 키까지 쌓으면 손을 뗀 뒤에도 한참 넘어간다.
    if (waiting && held) return;
    rest = waiting ? rest + pages : pages;
    heading = direction;
    void turnRest();
  }

  /** 남은 쪽을 넘긴다. 다음 조각을 받지 못했으면 거기까지 넘긴 쪽을 보이고 기다린다. */
  async function turnRest(): Promise<void> {
    turns += 1;
    const mine = turns;
    const direction = heading;
    /** 마지막 한 쪽을 넘기기 전에 보던 쪽. 아직 보이지 않은 것이 없으면 `null`이다. */
    let before: { segment: Segment; page: number } | null = null;
    const show = async () => {
      if (!before) return;
      const from = before;
      before = null;
      // 그리기를 기다리지 않는다. 그 사이에 책을 닫거나 창이 바뀌어도 넘긴 쪽이 남아야 한다.
      report();
      await tick();
      if (!alive) return;
      if (slide > 0 && mine === turns) slideFrom(from.segment, from.page, direction);
    };

    // 움직이는 채로 쪽을 바꾸면, 멈춘 뒤에 글자의 자리를 재도 움직이던 때의 것이 나온다(Chromium).
    stopSliding();
    while (rest > 0) {
      // 글꼴이 와서 쪽이 달라졌으면 먼저 맞춘다. 앞서 센 쪽 번호로 넘기면 다른 쪽이 나온다(#173).
      catchUpFonts();
      const seen = { segment: current, page };
      if (turnOne(direction)) {
        before = seen;
        rest -= 1;
      } else if (around[direction] === null) {
        rest = 0;
        if (direction === 'next') onpast();
      } else {
        await show();
        if (!alive || mine !== turns) return;
        try {
          await fetchSide(direction);
          await tick();
        } catch (reason) {
          if (mine !== turns) return;
          const pages = rest;
          rest = 0;
          onerror(reason, () => turn(direction, { pages }));
          return;
        }
        if (!alive || mine !== turns) return;
        stopSliding();
      }
    }
    await show();
  }

  /** 한 쪽 넘긴다. 그쪽 조각이 없으면 `false`다. */
  function turnOne(direction: Direction): boolean {
    const to = turnPage(page, pagesOf(articleOf(current)), direction);
    if (to !== null) {
      page = to;
      return true;
    }
    const segment = around[direction];
    if (!segment) return false;
    page = direction === 'next' ? 0 : pagesOf(articleOf(segment)) - 1;
    enter(segment);
    return true;
  }

  /** 앞이나 뒤의 조각으로 넘어간다. `keep`이면 있던 글을 그대로 둔다(`keepAround`). */
  function enter(segment: Segment, keep = false) {
    const all = shown;
    const at = all.indexOf(segment);
    if (keep) keepAround(all, at);
    else dropBehind();
    around = { prev: all[at - 1], next: all[at + 1] };
    current = segment;
    loading = {};
    prefetch();
  }

  /**
   * NVDA는 읽는 자리를 글의 맨 앞부터 센 글자 수로 안다. 키를 처리하는 사이에 앞의 글이 빠지면 빠진 만큼 뒤로
   * 튄다. 빠르게 읽는 동안에는 지나온 글을 빼지 않고, 천천히 읽거나 멈추면 뺀다(#214). 뒤의 글도 남긴다. 겹친
   * NVDA는 먼 곳으로 한 번 스크롤했다가 다음 키에 제자리로 돌아오기도 해서, 그 자리의 글이 있어야 한다. `at`은 넘어갈
   * 조각이 `all`에서 몇 번째인지다.
   */
  function keepAround(all: Segment[], at: number) {
    const passed = all.slice(all.indexOf(current), at);
    behind = withinLimit(all.slice(0, Math.max(0, at - 1)));
    const later = all.slice(at + 2);
    ahead = charsIn(later) <= SPARE_CHARS ? later : [];
    const kept = [...behind, ...all.slice(Math.max(0, at - 1), at)];
    whole = new Set(kept.filter((each) => whole.has(each) || passed.includes(each)));
  }

  /**
   * 장을 거슬러 넘으면 앞의 글을 넉넉히 모아 한 번에 붙인다. 넘을 때마다 붙이면 그때마다 키와 겹쳐, 붙인 만큼
   * 앞으로 튈 수 있다(#214).
   */
  async function gatherBefore() {
    // 긴 장은 넘는 일이 드물어 모아도 붙이는 횟수가 줄지 않는다. 앞 장까지 다 읽히게 하면 메모리만 는다.
    if (charsIn([current]) > SPARE_CHARS) return;
    const before = shown.slice(0, shown.indexOf(current));
    const left = before
      .filter((each) => whole.has(each))
      .reduce((sum, each) => sum + lineCount(each), 0);
    const [first] = shown;
    if (gathering || left >= FEW_LINES) return;
    if (first.start === bookStart && before.every((each) => whole.has(each))) return;
    gathering = true;
    try {
      const { added, start } = await loadBefore(first, (from) => load(from, 'prev'), before);
      if (start) bookStart = (added[0] ?? first).start;
      // 그사이 멈췄거나 앞의 글을 뺐으면 쓰지 않는다. 다시 넘으면 다시 받는다.
      if (!alive || clearing === undefined || shown[0].start > first.start) return;
      const all = [...added.filter((each) => each.start < shown[0].start), ...shown];
      const at = all.indexOf(current);
      behind = all.slice(0, Math.max(0, at - 1));
      whole = new Set(all.slice(0, at));
      around = { ...around, prev: at > 0 ? all[at - 1] : null };
    } catch {
      // 장을 넘을 때 하나씩 받고, 그때도 받지 못하면 알린다.
    } finally {
      gathering = false;
    }
  }

  function dropBehind() {
    clearTimeout(clearing);
    clearing = undefined;
    if (behind.length > 0) behind = [];
    if (ahead.length > 0) ahead = [];
    if (whole.size > 0) whole = new Set();
  }

  /** `turned`가 거짓이면 쪽은 그대로인데 자리만 알리는 것이다. */
  function report(byReader = true, turned = byReader) {
    const found = top();
    if (!found) return;
    anchor = { para: found.para, ch: found.ch };
    reported = found;
    onmove(found, byReader);
    look(turned);
  }

  /** 편 쪽의 첫 글자. 조각에 문단이 하나도 없을 때만 `null`이고, Rust는 그런 조각을 주지 않는다. */
  export function top(): SegmentAt | null {
    const article = articleOf(current);
    const found = firstPlace(
      article,
      (rect) => pageOf(article, rect) < page,
      (rect) => pageOf(article, rect) > page,
    );
    return found && { segment: current, ...found.place };
  }

  /**
   * 편 쪽이 `at`일 때 스크롤해 두는 거리. 앞 쪽의 글도 스크롤로 닿게 한다. 글을 그만큼 오른쪽에 두어 보이는
   * 것은 그대로다. 브라우저는 스크롤을 화면의 픽셀에 맞추므로, 화면 배율이 몇 %든 나누어떨어지게 올린다.
   * CSS 변수로 넘기지 않고 요소마다 `left`를 적는다. 변수는 문단이 모두 물려받아, 넘길 때마다 조각 전체의
   * 스타일을 다시 계산하고 메모리가 는다(#169).
   */
  const roomFor = (at: number) => Math.ceil((at * step) / 100) * 100;

  /** 틀의 왼쪽에 오는 쪽. 앞뒤 조각은 한 쪽 밖에 둔다. 틀 안에 두면 읽어도 스크롤이 오지 않는다. */
  const pageIn = (segment: Segment) => (segment === current ? page : -1);

  const scrolledTo = (room: number) => (clip: HTMLElement) => {
    clip.scrollLeft = room;
  };

  /** 읽기 프로그램이 한 번에 읽는 것. 여러 줄로 읽는 문단은 줄마다, 아니면 문단이다. */
  const linesIn = (article: HTMLElement) => [
    ...article.querySelectorAll<HTMLElement>('[data-line], [data-p]:not(:has([data-line]))'),
  ];

  /**
   * 화면 읽기 프로그램이 읽는 줄이나 문단. 읽기 프로그램은 줄(한 줄로 읽는 문단이면 문단)의 가운데를 화면
   * 가운데에 놓는다. `middle`은 그때 화면 가운데에 온 곳을 조각의 왼쪽부터 잰 거리다.
   */
  function lineRead(
    article: HTMLElement,
    middle: number,
    upward: boolean,
  ): HTMLElement | undefined {
    const { left } = article.getBoundingClientRect();
    // 한 쪽의 줄은 가운데가 모두 같다. 다른 쪽에서 왔으므로 내려가면 그 쪽의 첫 줄, 거슬러 가면 마지막 줄이다.
    // 다른 읽기 프로그램은 나뉜 줄이 아니라 문단에 맞추기도 한다.
    const isRead = (line: HTMLElement) => {
      const rect = line.getBoundingClientRect();
      return Math.abs((rect.left + rect.right) / 2 - left - middle) <= 2;
    };
    const lines = linesIn(article);
    return (
      lines.filter(isRead).at(upward ? -1 : 0) ??
      [...article.querySelectorAll<HTMLElement>('[data-p]')].find(isRead)
    );
  }

  /** `at`쪽에 걸친 줄의 수. */
  const linesOn = (article: HTMLElement, at: number) =>
    linesIn(article).filter((line) => {
      const rects = line.getClientRects();
      const [first, last] = [rects[0], rects[rects.length - 1]];
      return first && pageOf(article, first) <= at && pageOf(article, last) >= at;
    }).length;

  /** 읽는 줄이 있는 쪽. 편 쪽에 걸쳐 있으면 그 쪽이고, 아니면 줄이 시작하는 쪽이다. */
  function pageRead(article: HTMLElement, middle: number, read?: HTMLElement): number {
    if (read) {
      const pages = [...read.getClientRects()].map((rect) => pageOf(article, rect));
      return article === articleOf(current) && pages.includes(page) ? page : pages[0];
    }
    // 문단이 아닌 것을 읽었으면 가운데가 있는 쪽이다.
    return Math.min(Math.max(0, Math.floor(middle / step)), pagesOf(article) - 1);
  }

  /**
   * 화면 읽기 프로그램이 읽는 글을 보이려고 스크롤했다. 스크롤은 되돌리고 그 글이 있는 쪽을 편다. 앞뒤
   * 조각의 글이면 그 조각으로 넘어간다. 읽는 곳은 이렇게만 알 수 있다. 키, 초점, 선택은 앱에 오지
   * 않는다(#151).
   */
  function onscroll(segment: Segment, clip: HTMLElement) {
    // 화면에서 뺀 뒤에도 올 수 있다.
    if (!alive || !shown.includes(segment)) return;
    const at = pageIn(segment);
    const room = roomFor(Math.max(0, at));
    const moved = clip.scrollLeft - room;
    if (Math.abs(moved) <= 1) return;
    followed = true;
    const article = articleOf(segment);
    const middle = at * step + moved + box.width / 2;
    const upward =
      segment === current ? moved < 0 : shown.indexOf(segment) < shown.indexOf(current);
    const read = lineRead(article, middle, upward);
    const to = pageRead(article, middle, read);
    clip.scrollLeft = room;
    const paragraph = read?.closest<HTMLElement>('[data-p]');
    // 문단에 맞췄으면 -1이라 첫 줄로 센다.
    const line = [...(paragraph?.querySelectorAll('[data-line]') ?? [])].indexOf(read!);
    const quick = pace.isQuick(shown, segment, {
      para: Number(paragraph?.dataset.p ?? 0),
      line: Math.max(0, line),
    });
    if (to === at) return;
    // 다음 조각을 기다리던 넘기기는 그만둔다. 나중에 움직인 쪽을 따른다.
    turns += 1;
    rest = 0;
    stopSliding();
    // 거슬러 갈 때와, 글을 남겨 둔 사이에 멀리 튀었을 때도 남긴다. 튄 것은 다음 키에 돌아올 수 있다.
    const keep = quick || upward || (pace.jumped && clearing !== undefined);
    if (segment !== current) enter(segment, keep);
    else if (!keep) dropBehind();
    page = to;
    clearTimeout(clearing);
    clearing = keep
      ? setTimeout(dropBehind, pauseAfter(linesOn(articleOf(segment), to)))
      : undefined;
    if (keep && upward) void gatherBefore();
    report();
  }

  /** 스크롤 모드와 달리 붙이는 조각이 보이는 글을 밀지 않는다. */
  export const settled = () => true;

  /** 지금 화면에 걸친 조각. */
  export function shownSegments(): Segment[] {
    return [current];
  }

  /** 넘길 때마다 바로 알리므로 남은 것이 없다. */
  export function flush(): void {}

  /**
   * 이 화면을 떠나기 전에 부른다. 고른 검색 결과를 보이느라 알린 자리가 화면에 없으면, 돌아왔을 때 보던
   * 쪽이 나오게 편 쪽을 알린다.
   */
  export function leave(): void {
    if (!shows(reported)) report(true, false);
  }

  /** 지금 조각에서 그 자리. 없으면 `null`이다. 조각을 다르게 나눴을 수 있어 문단의 원본 위치로 찾는다. */
  function placeOf({ segment, para, ch }: SegmentAt): Place | null {
    const byte = segment.paragraphs[para]?.b;
    const index = current.paragraphs.findIndex(({ b }) => b === byte);
    return index < 0 ? null : { para: index, ch };
  }

  /** 그 자리가 지금 쪽에 있는지. 쪽에서는 줄이 잘리지 않는다. */
  export function shows(at: SegmentAt): boolean {
    const place = placeOf(at);
    const article = articleOf(current);
    const rect = place && rectAt(article, place);
    return !!rect && pageOf(article, rect) === page;
  }

  // 이미 보이는 검색 결과를 고르면 쪽은 그대로다. 그 뒤에 단이나 창이 바뀌어도 고른 글이 보이게 한다.
  const found = getFound();
  let lastFound = untrack(found);
  $effect(() => {
    const picked = found();
    if (picked === lastFound) return;
    lastFound = picked;
    if (picked) untrack(() => shows(picked.at) && (anchor = placeOf(picked.at)!));
  });
</script>

<div class="view" bind:this={view} style:width="{box.width}px" style:height="{box.height}px">
  {#each shown as segment (segment.start)}
    {const at = $derived(pageIn(segment))}
    {const room = $derived(roomFor(Math.max(0, at)))}
    <!-- 틀은 접근성 트리에 넣지 않는다. 숨길 때마다 빠지고 들어가면 글이 새로 붙은 것이 된다. -->
    <div
      role="none"
      class={[
        'clip',
        {
          hidden: segment !== current,
          before: segment === around.prev || behind.includes(segment),
          whole: whole.has(segment),
          silent: segment === around.prev && !followed,
          leaving: segment === leaving,
        },
      ]}
      onscroll={({ currentTarget }) => onscroll(segment, currentTarget)}
      {@attach scrolledTo(room)}
    >
      <article
        data-seg={segment.start}
        style:column-count={spread.columns}
        style:column-gap="{spread.gap}px"
        style:left="{room}px"
        style:transform="translateX({-at * step}px)"
      >
        <Article {segment} />
      </article>
    </div>
  {/each}
  {#if atLast && tail}
    <div class="tail" bind:this={after} onfocusin={() => (shownThen = shownText())}>
      {@render tail()}
    </div>
  {/if}
</div>

<style>
  .view {
    position: relative;
  }

  /* 단 밖으로 조금 나온 글자 획까지 보이되 옆 쪽은 보이지 않게 자른다. */
  .clip {
    position: absolute;
    overflow: hidden;
    margin: 0 -12px;
    padding: 0 12px;
    inset: 0;
  }

  /*
    마지막 쪽의 글도 화면 가운데까지 스크롤되게 한다. 못 하면 어느 문단을 읽는지 가를 수 없다(#151). 보통
    글로 찬 조각의 열 배가 넘게 길게 두어 쪽마다 바꾸지 않는다(#169). 한 글자짜리 문단만 상한까지
    이어지는 식이면 조각이 더 길 수 있다. 요소로 두면 빈 칸이 읽히고 골라진다.
  */
  .clip::after {
    position: absolute;
    top: 0;
    left: 0;
    width: 4000000px;
    height: 1px;
    content: '';
  }

  /*
    책의 끝에 이어 읽힐 것. 화면에는 보이지 않는다. 조각의 틀(.clip) 안에 두지 않는다. 읽기 프로그램에서
    단추로 건너뛰기만 해도 틀이 스크롤되어 마지막 쪽이 펴지고, 읽던 자리를 잃고 다 읽은 책이 된다(#204).
  */
  .tail {
    position: absolute;
    overflow: hidden;
    width: 1px;
    height: 1px;
    clip-path: inset(50%);
    pointer-events: none;
    user-select: none;
    white-space: nowrap;
  }

  /* 문단을 흐름에 두면 마지막 문단을 골라 복사할 때 끝에 줄바꿈이 더 붙는다(Chromium). */
  .tail :global(p) {
    position: absolute;
  }

  /*
    화면 읽기 프로그램이 장을 넘어 이어 읽게 앞뒤 조각을 숨기지 않는다(#151). 틀 밖에 있어 보이지 않는다.
    마우스와 글자 선택에는 걸리지 않게 한다. article만 숨기고 문단을 보이게 두면, 그 장으로 넘어갔을 때
    NVDA가 가운데 문단을 건너뛴다.
  */
  .hidden:not(.leaving) {
    pointer-events: none;
    user-select: none;
  }

  /*
    앞 조각은 마지막 열 문단만, 읽는 곳을 한 번 따라간 뒤부터 읽힌다. 읽기 프로그램은 책을 열면 글의 맨
    위에서 시작한다. 그때 앞 조각이 있으면 첫 ↓에 앞 장으로 가서 읽던 자리를 잃는다. 한 문단만 두면, ↑를
    빠르게 눌러 넘어갈 때 나머지가 NVDA에 닿기 전에 다음 ↑가 와서 책 제목으로 튄다.
  */
  .silent:not(.leaving) :global([data-p]),
  .before:not(.whole, .leaving) :global([data-p]:not(:nth-last-child(-n + 10))) {
    visibility: hidden;
  }

  /*
    앞 조각은 틀도 숨긴다. 보이면 글을 끌어 고르다 여백에 닿았을 때 Chromium이 가장 가까운 글로 앞 조각을
    골라, 선택이 지금 장의 처음까지 뒤집힌다. article은 따로 보이게 두므로 위에서 남긴 문단은 읽힌다.
  */
  .before:not(.leaving) {
    visibility: hidden;
  }

  article {
    position: relative;
    /*
      직접 적는다. 물려받게만 두면, 움직이던 글을 숨겼다가 다시 보일 때 Chromium이 숨긴 채로 두기도 한다.
    */
    visibility: visible;
    height: 100%;
    column-fill: auto;
    orphans: 1;
    widows: 1;
  }
</style>
