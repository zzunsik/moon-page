<!-- 서재 화면(docs/DESIGN.md 7.6절). -->
<script lang="ts">
  import { tick, untrack, type ComponentProps } from 'svelte';
  import type { LibraryItem } from '../ipc/types/LibraryItem';
  import type { LibraryShelves } from '../ipc/types/LibraryShelves';
  import type { LibrarySort } from '../ipc/types/LibrarySort';
  import { markLibrary } from '../perf';
  import { lastBookOpenedLate, lastBookWritten } from '../reader/book.svelte';
  import { files } from '../state/files.svelte';
  import { folder } from '../state/folder.svelte';
  import { library } from '../state/library.svelte';
  import { movedFolders } from '../state/moved-folders.svelte';
  import { settings } from '../state/settings.svelte';
  import { view, type Entered } from '../state/view.svelte';
  import { text } from '../strings/ko';
  import {
    enteredEntries,
    entryBooks,
    entryContents,
    entryKey,
    entryTitle,
    findGroup,
    groupedShelf,
    groupKey,
    groupsOf,
    isGroup,
    moveNotice,
    suggestTitle,
    workKey,
    workPlaceNotice,
    type Entry,
  } from '../work-entries';
  import BookCard from './BookCard.svelte';
  import BookGrid from './BookGrid.svelte';
  import BookPanel from './BookPanel.svelte';
  import Button from './Button.svelte';
  import ContinueCard from './ContinueCard.svelte';
  import GroupDialog from './GroupDialog.svelte';
  import GroupPanel from './GroupPanel.svelte';
  import Icon from './Icon.svelte';
  import PickBar from './PickBar.svelte';
  import PutInGroupDialog from './PutInGroupDialog.svelte';
  import Segments from './Segments.svelte';
  import Select from './Select.svelte';
  import SelectedBook from './SelectedBook.svelte';
  import SettingsSheet from './SettingsSheet.svelte';
  import ToolbarButton from './ToolbarButton.svelte';
  import WorkPanel from './WorkPanel.svelte';

  interface Props {
    /** 작은 창이라 오른쪽 패널이 본문을 덮는지. */
    covering: boolean;
    /** 오른쪽 패널이 열려 있는지. */
    panelOpen: boolean;
    /** 작품으로 묶거나 묶음에 넣을 책을 고르는 중인지. */
    pickingBooks: boolean;
  }

  let { covering, panelOpen = $bindable(), pickingBooks = $bindable() }: Props = $props();

  const id = $props.id();
  const sorts = (['recent', 'title', 'added'] as const).map((value) => ({
    value,
    label: text(`library.sort.${value}`),
  }));

  const views = (['groups', 'all'] as const).map((value) => ({
    value,
    label: text(`library.view.${value}`),
  }));

  /**
   * 열린 패널. `book`, `work`, `group`은 정보를 보는 책, 작품, 묶음이다. `from`은 작품 정보에서 책 정보를 열었을 때
   * 그 작품이다.
   */
  let panel = $state.raw<
    'settings' | { book: number; from?: number } | { work: number } | { group: number } | null
  >(null);
  /**
   * 작품으로 묶거나(`work`) 묶음에 넣을(`group`) 책을 고르는 중. `target`은 책을 더할 작품이나 묶음이고, 새로 만들거나
   * 아직 고르지 않았으면 `null`이다. `picked`는 고른 차례다.
   */
  let picking = $state.raw<{
    kind: 'work' | 'group';
    target: number | null;
    picked: string[];
  } | null>(null);
  /** 고른 책을 묶기 전에 묻는 중. 묶는 동안 목록이 바뀌어도 물을 때의 값을 보인다. */
  let grouping = $state.raw<{
    suggested: string | null;
    moving: string[];
    place: string | null;
  } | null>(null);
  /** 고른 책을 묶음에 넣기 전에 묻는 중. */
  let putting = $state.raw<Pick<
    ComponentProps<typeof PutInGroupDialog>,
    'groups' | 'target' | 'moving'
  > | null>(null);
  /** 고른 칸의 이름(`entryKey`). 칸이 초점을 받으면 골라진다. 읽다가 돌아왔으면 읽던 책이다. */
  let selected = $state<string | null>(null);
  let heading: HTMLHeadingElement;
  let body: HTMLDivElement | null;
  let grid = $state<BookGrid>();

  /** 서재의 모든 책과 작품. */
  const all = $derived(library.current?.items ?? []);
  const groups = $derived(all.length > 0 ? (library.current?.groups ?? []) : []);
  const grouped = $derived<Entry[]>(library.current ? groupedShelf(library.current) : []);
  /** 보이는 묶음이 있는지. 책이 없는 폴더의 묶음은 숨는다. */
  const hasGroups = $derived(all.length > 0 && grouped.some(isGroup));
  const shelves = $derived(settings.current?.['library.view'] ?? 'groups');
  /** 묶음마다 모은 서재. 묶음이 없거나 모든 책을 보기로 했으면 `all`이다. */
  const shelf = $derived<Entry[]>(hasGroups && shelves === 'groups' ? grouped : all);
  const path = $derived(view.current.name === 'library' ? view.current.path : []);
  const entered = $derived(
    enteredEntries(
      shelf,
      path.map(({ key }) => key),
    ),
  );
  /** 들어가 있는 칸. 묶을 책은 서재 전체에서 고르므로 고르는 동안에는 밖에 있는 것으로 본다. */
  const inside = $derived(picking ? undefined : entered.at(-1));
  /** 지금 보이는 칸. */
  const items = $derived<Entry[]>(picking ? all : ((inside && entryContents(inside)) ?? shelf));
  const insideGroup = $derived(inside && isGroup(inside) ? inside : undefined);
  const insideWork = $derived(inside && !isGroup(inside) ? inside : undefined);
  const count = $derived(all.reduce((count, item) => count + entryBooks(item).length, 0));
  const infoBook = $derived(
    typeof panel === 'object' && panel && 'book' in panel ? panel.book : null,
  );
  /** 정보를 보는 책이 있는 칸. 작품에 든 책이면 작품의 칸이다. */
  const infoEntry = $derived(all.find((item) => infoBook && entryBooks(item).includes(infoBook)));
  /** 정보를 보는 책, 작품, 묶음의 칸 가운데 지금 보이는 것. */
  const infoCell = $derived(
    items.find((item) => {
      if (infoBook === null) return item === workItem || item === groupItem;
      return !isGroup(item) && entryBooks(item).includes(infoBook);
    }),
  );
  const infoItem = $derived(
    infoEntry?.work?.volumes.find(({ item }) => item.book === infoBook)?.item ?? infoEntry,
  );
  const workItem = $derived(
    typeof panel === 'object' && panel && 'work' in panel ? findWork(panel.work) : undefined,
  );
  const infoGroup = $derived(
    typeof panel === 'object' && panel && 'group' in panel ? panel.group : null,
  );
  /** 정보를 보는 묶음. 모든 책을 보고 있어도 있다. */
  const groupItem = $derived(infoGroup === null ? undefined : findGroup(grouped, infoGroup));
  /** 책을 더할 작품. */
  const target = $derived(
    picking?.kind === 'work' && picking.target !== null ? findWork(picking.target) : undefined,
  );
  /** 책을 더할 묶음. */
  const targetGroup = $derived(
    picking?.kind === 'group' ? groups.find(({ group }) => group === picking?.target) : undefined,
  );
  /** 고를 수 있는 것. 책을 더할 작품과, 더할 묶음에 이미 든 것은 뺀다. */
  const candidates = $derived(
    all.filter((item) => item !== target && !(targetGroup && item.group === targetGroup.group)),
  );
  const choices = $derived(picking ? candidates : items);
  /** 고르는 동안 격자 위에 붙는 막대의 글. */
  const pickTexts = $derived.by(() => {
    if (picking?.kind === 'group') {
      const message = targetGroup
        ? text('group.pick.add', { title: targetGroup.title })
        : text('group.pick');
      const name = targetGroup?.title;
      return { label: text('group.put'), message, name, confirm: text('group.put') };
    }
    return {
      label: text('work.group'),
      message: target ? text('work.pick.add', { title: entryTitle(target) }) : text('work.pick'),
      name: target && entryTitle(target),
      confirm: text(target ? 'work.pick.add.confirm' : 'work.pick.group'),
    };
  });
  /** 격자의 제목. 묶음별로 보고 있으면 "모든 책"이 아니다. */
  const listLabel = $derived.by(() => {
    if (insideGroup) return items.some(isGroup) ? 'library.grouped' : 'group.inside';
    if (inside) return 'library.inside';
    return picking || shelf === all ? 'library.all' : 'library.grouped';
  });
  /** 묶음 안의 작품에서 나가면 서재가 아니라 묶음이다. */
  const leaveLabel = $derived(text(entered.length > 1 ? 'library.leave.group' : 'library.leave'));
  const picked = $derived(candidates.filter((item) => picking?.picked.includes(entryKey(item))));
  const covered = $derived(panelOpen && covering);
  const selectedItem = $derived(items.find((item) => entryKey(item) === selected));
  /** 고른 책을 보일 자리가 있는 화면인지. 좁은 창에서는 ⋯로 본다. */
  const hasDetails = $derived(!covering && !picking && all.length > 0);
  /** 고른 책을 보이는지. 다른 패널이 열려 있으면 그 패널이 자리를 쓴다. */
  const details = $derived(
    hasDetails &&
      panel !== 'settings' &&
      !infoItem &&
      !workItem &&
      !groupItem &&
      (settings.current?.['library.details'] ?? true),
  );
  // 설정을 읽지 못했으면 기본 정렬로 보인다. 읽기 전에는 정렬을 몰라 기다린다.
  const sort = $derived(
    settings.current?.['library.sort'] ?? (settings.failed ? 'recent' : undefined),
  );

  $effect(() => {
    if (sort) void load(sort);
  });

  // 읽는 동안 작품이나 묶음에 없는 책을 열었으면 돌아올 자리가 그 안이 아니다. 책이 있는 데까지만 나온다.
  untrack(() => {
    const opened = view.lastBook;
    if (inside && opened !== null) {
      const depth = entered.filter((entry) => entryBooks(entry).includes(opened)).length;
      if (depth < entered.length) view.leaveTo(depth);
    }
    selected = lastRead();
  });

  /** 처음 받은 목록에서 초점을 정했는지. */
  let arrived = false;
  // 들어가 있던 작품이나 묶음이 풀리거나 작품에 파일이 하나만 남았으면 밖으로 나온다. 고른 파일은 밖에서도 고른 채로 둔다.
  $effect(() => {
    if (entered.length === path.length) return;
    view.leaveTo(entered.length);
    if (arrived) void untrack(keepFocus);
  });

  // 폴더를 추가하면 보던 책이 폴더의 묶음 안으로 들어가 칸이 사라진다. 거기 있던 초점을 그 묶음으로 옮긴다.
  // 안으로 들어가거나 나올 때는 `enter`와 `leave`가 옮긴다.
  let shown: { items: Entry[]; place: string } | undefined;
  $effect.pre(() => {
    const now = { items, place: `${picking !== null} ${path.map(({ key }) => key).join()}` };
    const regrouped = shown && shown.items !== now.items && shown.place === now.place;
    shown = now;
    if (regrouped && document.activeElement?.closest('main li')) void untrack(keepFocus);
  });

  async function load(sort: LibrarySort) {
    // 방금 읽은 책의 진행률이 나오게 한다.
    await lastBookWritten();
    await library.load(sort);
    markLibrary();
    // 기다리지 않는다. 느린 드라이브에서는 몇 초 걸린다.
    void movedFolders.check();
    await focusBook();
    arrived = true;
    // 책이 다 열리기 전에 나왔으면 목록을 먼저 보이고, 열린 뒤에 한 번 더 받는다.
    if (!(await lastBookOpenedLate()) || view.current.name !== 'library') return;
    await library.load();
    await tick();
    // 차례가 바뀌면 초점이 있던 책의 자리가 옮겨져 초점을 잃을 수 있다. 초점이 있으면 그대로 둔다.
    if (document.activeElement !== document.body) return;
    focused = false;
    await focusBook();
  }

  /** 읽기 화면에서 마지막으로 연 책의 칸. */
  function lastRead(): string | null {
    const entry = lastEntry();
    return entry ? entryKey(entry) : null;
  }

  function lastEntry(): Entry | undefined {
    const opened = view.lastBook;
    return opened === null ? undefined : items.find((item) => entryBooks(item).includes(opened));
  }

  function findWork(work: number): LibraryItem | undefined {
    return all.find((item) => item.work?.work === work);
  }

  const elementId = (item: Entry) => `${id}-${entryKey(item)}`;

  $effect(() => {
    panelOpen =
      panel === 'settings' ||
      infoItem !== undefined ||
      workItem !== undefined ||
      groupItem !== undefined;
    return () => (panelOpen = false);
  });

  // 패널이 열리고 닫히면 격자의 너비가 바뀐다. 그려지기 전에 맞춘다.
  $effect(() => {
    void [panel, details];
    grid?.settle();
  });

  // 창이 좁아지면 고른 책 칸과 그 칸을 여는 단추가 사라진다. 거기에 있던 초점을 고른 책으로 옮긴다.
  // 다른 패널이 열려 있으면 그 패널이 서재를 덮으므로 패널로 옮긴다.
  let wide = false;
  $effect.pre(() => {
    const narrowed = wide && covering;
    wide = !covering;
    if (narrowed && document.activeElement !== document.body) void untrack(keepFocus);
  });

  /** 초점이 있던 것이 사라졌으면 고른 칸이나 제목으로 옮긴다. */
  export async function keepFocus() {
    await tick();
    // 기다리는 동안 책이 열려 서재가 사라졌다.
    if (!body) return;
    // 떠 있는 대화 상자는 닫힐 때 원래 자리로 초점을 돌려준다. 그 자리가 사라졌는지는 닫힌 뒤에 본다.
    const dialog = document.querySelector('dialog[open]');
    if (dialog) {
      dialog.addEventListener('close', () => void keepFocus(), { once: true });
      return;
    }
    const focused = document.activeElement;
    if (focused !== document.body && !focused?.closest('[inert]')) return;
    // 고른 책이 묶음 안으로 들어갔으면 그 묶음의 칸으로 간다.
    const chosen = selectedItem ?? all.find((item) => entryKey(item) === selected);
    const cell = chosen && cellOf(chosen);
    if (covered) body.querySelector<HTMLElement>('aside button')?.focus();
    else if (cell) await focusEntry(cell);
    // 칸은 초점을 받으면 골라진다. 고른 책이 없으면 고르지 않는 곳에 둔다.
    else (document.getElementById(`${id}-continue`) ?? heading)?.focus();
  }

  $effect(() => {
    pickingBooks = picking !== null;
    return () => (pickingBooks = false);
  });

  // 서재를 열면 Enter로 이어 읽게 하고(LIB-02), 책을 열다 말고 돌아왔으면 그 책에 둔다.
  // 그사이 사용자가 옮긴 초점은 빼앗지 않는다.
  let focused = false;
  async function focusBook() {
    if (focused) return;
    focused = true;
    selected ??= lastRead();
    await tick();
    // 작품 안에는 이어 읽기 카드가 없다.
    const last = inside ? undefined : library.current?.continue?.item;
    // 읽는 동안 그 책이 작품이나 묶음에서 빠졌으면 이어 읽을 파일이나 첫 칸을 고른다.
    const entry = lastEntry() ?? (inside && firstInside(inside));
    // 이어 읽기 카드의 책이면 묶음 안에 있어도 카드에 둔다.
    const onCard = last && view.lastBook !== null && entryBooks(last).includes(view.lastBook);
    const other = entry && !onCard ? entry : null;
    if (other) await grid?.draw(other);
    const button =
      (other && document.getElementById(elementId(other))) ??
      document.getElementById(`${id}-continue`);
    const take = () => {
      if (document.activeElement === document.body) button?.focus();
    };
    // 책을 열지 못한 까닭을 알리는 대화 상자가 떠 있으면 닫은 뒤에 옮긴다.
    const dialog = document.querySelector('dialog[open]');
    if (dialog) dialog.addEventListener('close', take, { once: true });
    else take();
  }

  function focus(element: string) {
    document.getElementById(element)?.focus();
  }

  /** 지금 보이는 칸 가운데 `item`이거나 그것이 통째로 든 칸. */
  function cellOf(item: Entry): Entry | undefined {
    const books = entryBooks(item);
    return (
      items.find((each) => entryKey(each) === entryKey(item)) ??
      items.find(
        (each) => books.length > 0 && books.every((book) => entryBooks(each).includes(book)),
      )
    );
  }

  async function focusEntry(item: Entry) {
    const cell = cellOf(item);
    if (!cell) return;
    await grid?.draw(cell);
    focus(elementId(cell));
  }

  function setSort(value: LibrarySort) {
    void settings.save({ 'library.sort': value });
  }

  function setShelves(value: LibraryShelves) {
    void settings.save({ 'library.view': value });
  }

  function openBook(book: number) {
    view.openBook(book);
  }

  /** 책이면 열고, 작품이나 묶음이면 안으로 들어간다. */
  function openEntry(item: Entry) {
    if (isGroup(item) || item.work) void enter(item);
    else openBook(item.book);
  }

  /** 안으로 들어가 있는 `item`에서 처음 고를 칸. 작품이면 읽던 파일이고, 묶음이면 첫 칸이다. */
  const firstInside = (item: Entry): Entry | undefined =>
    isGroup(item) ? items[0] : items.find((each) => entryBooks(each).includes(item.book));

  async function enter(item: Entry) {
    const cell = document.getElementById(elementId(item))?.closest('li');
    view.enter({ key: entryKey(item), top: cell?.getBoundingClientRect().top ?? 0 });
    closeEntryPanel();
    const first = firstInside(item);
    selected = first ? entryKey(first) : null;
    await tick();
    window.scrollTo(0, 0);
    if (first) await focusEntry(first);
    else heading.focus();
  }

  /** 들어가 있던 칸으로 나온다. 들어가 있지 않으면 `false`다. */
  export function leave(): boolean {
    const from = path.at(-1);
    if (!inside || !from) return false;
    view.leaveTo(path.length - 1);
    closeEntryPanel();
    selected = from.key;
    void returnTo(from);
    return true;
  }

  /** 초점과 스크롤을 들어가기 전으로 되돌린다. */
  async function returnTo({ key, top }: Entered) {
    const item = items.find((item) => entryKey(item) === key);
    if (!item) return;
    await grid?.draw(item);
    const button = document.getElementById(elementId(item));
    button?.focus({ preventScroll: true });
    await grid?.place(item, top);
    // 그사이 창이나 목록이 바뀌어 화면 밖이면 보이게 한다.
    const { top: now, bottom } = button?.getBoundingClientRect() ?? { top: 0, bottom: 1 };
    // 단추만 보이면 고른 표시가 잘려 칸을 스크롤한다.
    if (now >= window.innerHeight || bottom <= 0) {
      button?.closest('li')?.scrollIntoView({ block: 'nearest' });
    }
  }

  function closeEntryPanel() {
    if (panel !== 'settings') panel = null;
  }

  function toggleDetails() {
    // 다른 패널이 자리를 쓰고 있으면 그 패널을 닫고 보인다.
    const show = !details;
    panel = null;
    if (settings.current?.['library.details'] !== show) {
      void settings.save({ 'library.details': show });
    }
  }

  /** 누른 닫기 단추가 사라지므로 다시 여는 단추로 초점을 옮긴다. */
  async function closeDetails() {
    toggleDetails();
    await tick();
    focus(`${id}-details`);
  }

  function infoOf(item: Entry) {
    if (isGroup(item)) return { group: item.shelf.group };
    return item.work ? { work: item.work.work } : { book: item.book };
  }

  async function toggleInfo(item: Entry) {
    panel = item === infoCell ? null : infoOf(item);
    // 패널이 자리를 차지하면 격자의 열이 줄어 보던 책이 화면 밖으로 밀린다.
    await tick();
    document.getElementById(elementId(item))?.scrollIntoView({ block: 'nearest' });
  }

  /** 작품 정보에서 연 책의 정보를 닫으면 작품 정보로 돌아간다. */
  function closeInfo() {
    const from = typeof panel === 'object' && panel && 'book' in panel ? panel.from : undefined;
    panel = from !== undefined && findWork(from) ? { work: from } : null;
  }

  /** 패널을 닫는다. 연 단추가 이제 없으면 초점을 `item`의 칸에, 그 칸도 없으면 고른 칸에 둔다. */
  async function closePanel(item: Entry, close: () => void = () => (panel = null)) {
    close();
    await tick();
    await tick();
    if (document.activeElement !== document.body) return;
    if (cellOf(item)) await focusEntry(item);
    if (document.activeElement === document.body) await keepFocus();
  }

  async function startPicking(kind: 'work' | 'group', target: number | null, first: string[]) {
    panel = null;
    picking = { kind, target, picked: first };
    await tick();
    const [item] = picked.length > 0 ? picked : choices;
    if (item) await focusEntry(item);
  }

  function togglePick(item: Entry) {
    if (!picking) return;
    const key = entryKey(item);
    const rest = picking.picked.filter((each) => each !== key);
    const next = rest.length < picking.picked.length ? rest : [...rest, key];
    picking = { ...picking, picked: next };
  }

  async function stopPicking() {
    const first =
      target ?? (targetGroup && findGroup(grouped, targetGroup.group)) ?? picked[0] ?? items[0];
    picking = null;
    await tick();
    const item = inside ? (selectedItem ?? items[0]) : first;
    if (item) await focusEntry(item);
    // 묶음이 비었거나, 모든 책을 보고 있어 묶음의 칸이 없다.
    if (document.activeElement === document.body) await keepFocus();
  }

  /** 고른 차례대로 놓은 칸. 작품은 처음 고른 책의 묶음에 들어간다. */
  const inPickedOrder = () =>
    (picking?.picked ?? []).flatMap((key) => picked.find((item) => entryKey(item) === key) ?? []);

  /** 정할 것이나 알릴 것이 없으면 묻지 않고 더한다. */
  function confirmPicking() {
    if (picking?.kind === 'group') return confirmPutting();
    const moving = picked.flatMap((item) => moveNotice(item) ?? []);
    const suggested = target ? null : suggestTitle(picked.map(entryTitle));
    const place = workPlaceNotice(picked, groups, (target ?? inPickedOrder()[0])?.group);
    if (target && moving.length === 0 && !place) void group('');
    else grouping = { suggested, moving, place };
  }

  /** 넣을 묶음을 정했고 다른 묶음에서 옮겨 올 책이 없으면 묻지 않고 넣는다. */
  function confirmPutting() {
    const moving = groupsOf(picked, groups);
    if (targetGroup && moving.length === 0) return void put(targetGroup.group);
    // 고른 책이 모두 이미 든 묶음은 고를 것이 없다. 폴더의 묶음에는 직접 넣지 못한다.
    const others = groups.filter(
      ({ group, folder }) => !folder && !picked.every((item) => item.group === group),
    );
    putting = { groups: others, target: targetGroup?.group ?? null, moving };
  }

  async function put(to: number | string): Promise<'done' | 'too_long'> {
    if (!picking) return 'done';
    const books = inPickedOrder().flatMap(entryBooks);
    // 답을 기다리는 동안 고르기를 그만둘 수 있다.
    const [first] = picking.picked;
    let group = to;
    if (typeof group === 'string') {
      const created = await library.createGroup(group, books);
      if (created === 'too_long') return created;
      if (created === 'failed') return 'done';
      group = created;
    } else if (!(await library.putInGroup(group, books))) {
      return 'done';
    }
    picking = null;
    if (!inside) selected = shelves === 'groups' ? groupKey(group) : first;
    // 어느 묶음에 몇 권이 들었는지 바로 보인다. 모든 책을 보고 있으면 묶음의 칸이 없다.
    panel = { group };
    return 'done';
  }

  async function group(title: string): Promise<'done' | 'too_long'> {
    if (!picking) return 'done';
    const books = inPickedOrder().flatMap(entryBooks);
    let work = picking.target;
    if (work === null) {
      const created = await library.createWork(title, books);
      if (created === 'too_long') return created;
      if (created === 'failed') return 'done';
      work = created;
    } else if (!(await library.addToWork(work, books))) {
      return 'done';
    }
    picking = null;
    const made = findWork(work);
    if (!inside) selected = made ? entryKey(cellOf(made) ?? made) : workKey(work);
    // 순서를 바로 확인하고 고칠 수 있게 한다.
    panel = { work };
    return 'done';
  }

  /** 누른 "다시 찾기"가 사라지므로 책을 여는 단추로 초점을 옮긴다. */
  async function relocate(book: number, button: string) {
    if (!(await library.relocate(book))) return;
    await tick();
    focus(button);
  }

  async function removed() {
    // 작품 정보에서 한 권을 뺐으면 남은 책을 이어서 본다.
    closeInfo();
    if (!panel) await leavePanel();
  }

  /** 작품이나 묶음 안에서 풀었으면 고른 책이 서재에 남아 있다. */
  async function dissolved() {
    await leavePanel();
    if (selectedItem) await focusEntry(selectedItem);
  }

  async function leavePanel() {
    panel = null;
    // 닫힌 패널이 초점을 돌려줄 책이 이제 없다.
    await tick();
    heading.focus();
  }
</script>

<header inert={covered}>
  <div class="place">
    {#if inside}
      <ToolbarButton
        label={leaveLabel}
        title={text('library.leave.tip', { name: leaveLabel })}
        aria-keyshortcuts="Backspace"
        onclick={leave}
      >
        {#snippet icon()}<Icon name="back" size={20} />{/snippet}
      </ToolbarButton>
    {/if}
    <h1 bind:this={heading} class={{ entered: inside }} id="{id}-title" tabindex="-1">
      {inside ? entryTitle(inside) : text('library.title')}
    </h1>
  </div>
  {#if all.length > 0}
    <span class="count">
      {insideWork
        ? text('work.files', { count: items.length })
        : text('library.count', {
            count: (insideGroup ? entryBooks(insideGroup).length : count).toLocaleString('ko'),
          })}
    </span>
  {/if}
  <div class="tools">
    {#if hasGroups && !inside && !picking}
      <Segments
        label={text('library.view')}
        bind:value={() => shelves, setShelves}
        options={views}
      />
    {/if}
    {#if all.length > 0 && sort && !insideWork}
      <Select label={text('library.sort')} bind:value={() => sort, setSort} options={sorts} />
    {/if}
    <div class="buttons">
      {#if inside}
        {const open = $derived(workItem === inside || groupItem === inside)}
        <Button aria-expanded={open} onclick={() => (panel = open ? null : infoOf(inside))}>
          {text(insideGroup ? 'group.info' : 'work.info')}
        </Button>
      {:else if all.length > 0 && sort}
        <Button onclick={files.pick}>{text('files.open')}</Button>
        <Button onclick={folder.add}>{text('folder.add')}</Button>
      {/if}
      {#if hasDetails}
        <ToolbarButton
          id="{id}-details"
          label={text('library.details.toggle')}
          open={details}
          onclick={toggleDetails}
        >
          {#snippet icon()}<Icon name="panel" size={20} />{/snippet}
        </ToolbarButton>
      {/if}
      <ToolbarButton
        label={text('settings.open')}
        open={panel === 'settings'}
        onclick={() => (panel = panel === 'settings' ? null : 'settings')}
      >
        {#snippet icon()}<Icon name="settings" size={20} />{/snippet}
      </ToolbarButton>
    </div>
  </div>
</header>

<!-- 초점 순서가 머리, 패널, 본문이라 패널이 본문보다 앞에 있다(docs/DESIGN.md 11.1절). -->
<div bind:this={body} class={['body', { covering }]}>
  {#if covered}<div class="scrim"></div>{/if}
  {#if panel === 'settings'}
    <SettingsSheet {covering} onclose={() => (panel = null)} />
  {:else if infoItem}
    {#key infoItem.book}
      <BookPanel
        item={infoItem}
        {covering}
        onclose={() => void closePanel(infoItem, closeInfo)}
        onremoved={() => void removed()}
        onopen={openBook}
        onrelocate={(book) => void library.relocate(book)}
        ongroup={infoEntry?.work || all.length < 2
          ? undefined
          : () => void startPicking('work', null, [entryKey(infoItem)])}
        onput={infoEntry?.work
          ? undefined
          : () => void startPicking('group', null, [entryKey(infoItem)])}
      />
    {/key}
  {:else if workItem?.work}
    {const work = $derived(workItem.work)}
    {#key work.work}
      <WorkPanel
        item={workItem}
        {work}
        {covering}
        onclose={() => void closePanel(workItem)}
        onopen={openBook}
        onrelocate={(book) => void library.relocate(book)}
        oninfo={(book) => (panel = { book, from: work.work })}
        onadd={() => void startPicking('work', work.work, [])}
        ondissolved={() => void dissolved()}
        onput={() => void startPicking('group', null, [entryKey(workItem)])}
      />
    {/key}
  {:else if groupItem}
    {const group = $derived(groupItem.shelf.group)}
    {#key group}
      <GroupPanel
        group={groupItem}
        {covering}
        onclose={() => void closePanel(groupItem)}
        onadd={() => void startPicking('group', group, [])}
        ondissolved={() => void dissolved()}
      />
    {/key}
  {/if}
  <main inert={covered}>
    {#if library.current?.items.length === 0}
      <div class="empty">
        <span class="moon"><Icon name="moon" size={40} /></span>
        <h2>{text('library.empty.title')}</h2>
        <p>{text('library.empty.note')}</p>
        <div class="add">
          <Button kind="primary" onclick={files.pick}>{text('files.open')}</Button>
          <Button onclick={folder.add}>{text('folder.add')}</Button>
        </div>
        <p class="drop">{text('library.empty.drop')}</p>
      </div>
    {:else if library.current}
      {#if picking}
        <PickBar
          {...pickTexts}
          count={picked.flatMap(entryBooks).length}
          enough={picked.length > (picking.kind === 'group' || target ? 0 : 1)}
          onconfirm={confirmPicking}
          oncancel={() => void stopPicking()}
        />
      {:else if library.current.continue && !inside}
        <ContinueCard
          card={library.current.continue}
          buttonId="{id}-continue"
          onopen={openBook}
          onrelocate={(book) => void relocate(book, `${id}-continue`)}
        />
      {/if}
      <h2 class={['all', { inside }]} id="{id}-all">
        {text(listLabel)}
      </h2>
      {#if insideGroup && items.length === 0}<p>{text('group.empty')}</p>{/if}
      <!-- 다른 칸 안의 것은 새 격자다. 앞의 격자에서 맞춘 자리와 초점을 이어 쓰지 않는다. -->
      {#key inside && entryKey(inside)}
        <BookGrid
          bind:this={grid}
          items={choices}
          labelledby={inside ? `${id}-title ${id}-all` : `${id}-all`}
          picking={picking !== null}
          opened={infoCell}
          {selected}
          onreach={(item) => {
            if (!picking) selected = entryKey(item);
          }}
        >
          {#snippet card(item, place)}
            <BookCard
              {item}
              {place}
              buttonId={elementId(item)}
              infoOpen={item === infoCell}
              selected={!picking && entryKey(item) === selected}
              onselect={() => (selected = entryKey(item))}
              onopen={() => openEntry(item)}
              onrelocate={() => !isGroup(item) && void relocate(item.book, elementId(item))}
              oninfo={() => void toggleInfo(item)}
              picked={picking ? picking.picked.includes(entryKey(item)) : undefined}
              onpick={() => togglePick(item)}
            />
          {/snippet}
        </BookGrid>
      {/key}
    {:else if library.failed}
      <div class="empty">
        <p>{text('library.failed')}</p>
        <Button onclick={() => void library.load()}>{text('action.retry')}</Button>
      </div>
    {:else}
      <div class="empty"><p>{text('library.loading')}</p></div>
    {/if}
  </main>
  <!-- 격자에서 고른 것을 보이므로 격자 다음이다. 초점을 가져가지 않아 화살표로 옮기는 동안에도 그대로 있다. -->
  {#if details}
    <SelectedBook
      item={selectedItem}
      onopen={openBook}
      onrelocate={(book) => void library.relocate(book)}
      onclose={() => void closeDetails()}
    />
  {/if}
</div>

{#if grouping}
  <GroupDialog {...grouping} onconfirm={group} onclose={() => (grouping = null)} />
{/if}
{#if putting}
  <PutInGroupDialog {...putting} onconfirm={put} onclose={() => (putting = null)} />
{/if}

<style>
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-8) var(--space-12);
    padding: var(--space-32) var(--space-64) var(--space-24);
  }

  .place {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: var(--space-8);
  }

  /* 단추의 안쪽 여백만큼 당겨 아이콘을 아래의 칸과 맞춘다. */
  .place > :global(button) {
    margin-left: calc(-1 * var(--space-8));
  }

  h1 {
    margin: 0;
    font-family: var(--font-body);
    font-size: var(--title-lg);
    font-weight: 600;
    line-height: 1.25;
  }

  /* 작품 제목은 500자까지 쓸 수 있다. */
  .entered {
    display: -webkit-box;
    min-width: 0;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow-wrap: anywhere;
    word-break: keep-all;
  }

  /* 책을 뺀 뒤 읽기 위치만 옮기는 곳이다. 누를 수 없으므로 표시하지 않는다. */
  h1:focus {
    outline: none;
  }

  .count {
    margin-top: var(--space-8);
    color: var(--muted);
    font-size: var(--ui-md);
  }

  /* 가운데로 맞추면 소수 픽셀에 놓여 고르기 상자의 글자가 1px 어긋나 그려지기도 한다. */
  .tools {
    align-self: flex-end;
    margin-left: auto;
  }

  /* 자리가 모자라면 글자를 꺾지 않고 단추 묶음을 다음 줄로 내린다(NF-A11Y-11, #131). */
  .tools,
  .buttons {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-8) var(--space-12);
  }

  .buttons {
    white-space: nowrap;
  }

  .tools :global(.row > :first-child) {
    flex: none;
    color: var(--muted);
  }

  .body {
    display: grid;
    flex: 1;
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .body > :global(aside) {
    grid-area: 1 / 2;
  }

  main {
    display: flex;
    box-sizing: border-box;
    flex-direction: column;
    grid-area: 1 / 1;
    padding: 0 var(--space-64) var(--space-32);
  }

  /* 작은 창에서는 본문, 가림막, 패널을 한 칸에 겹친다. */
  .covering {
    grid-template-columns: minmax(0, 1fr);
  }

  .covering > :global(aside) {
    z-index: 2;
    grid-area: 1 / 1;
    justify-self: end;
  }

  /* 함께 못 쓰게 된 머리와 띠도 가린다. */
  .scrim {
    position: fixed;
    z-index: 1;
    inset: 0;
    background: var(--scrim);
  }

  .all {
    margin: var(--space-32) 0 var(--space-16);
    color: var(--muted);
    font-size: var(--ui-md);
    font-weight: 600;
  }

  /* 위에 이어 읽기 카드가 없다. */
  .inside {
    margin-top: 0;
  }

  .empty {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-12);
    text-align: center;
    word-break: keep-all;
  }

  .add {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--space-8);
  }

  .moon {
    color: var(--accent);
  }

  .empty h2 {
    margin: 0;
    font-family: var(--font-body);
    font-size: var(--title-md);
    font-weight: 600;
  }

  p {
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-lg);
  }

  .drop {
    padding: var(--space-16) var(--space-24);
    border: 1px dashed var(--muted);
    border-radius: var(--radius-control);
    font-size: var(--ui-md);
  }
</style>
