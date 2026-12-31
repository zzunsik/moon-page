import { tick } from 'svelte';
import { toAppError } from '../errors';
import { openChannel } from '../ipc/channels';
import {
  readerChoose,
  readerClose,
  readerEncodingPreview,
  readerNextFile,
  readerOpen,
  readerSavePosition,
  readerSeek,
  readerSeenEnd,
  readerSegment,
  readerSetEncoding,
  readerSetUnwrap,
  readerToc,
} from '../ipc/commands';
import type { BookEvent } from '../ipc/types/BookEvent';
import type { Candidate } from '../ipc/types/Candidate';
import type { Direction } from '../ipc/types/Direction';
import type { EncodingPreview } from '../ipc/types/EncodingPreview';
import type { NextFile } from '../ipc/types/NextFile';
import type { ReadyBook } from '../ipc/types/ReadyBook';
import type { SeekTo } from '../ipc/types/SeekTo';
import type { Segment } from '../ipc/types/Segment';
import type { SegmentAt } from '../ipc/types/SegmentAt';
import type { TocItem } from '../ipc/types/TocItem';
import type { TocKind } from '../ipc/types/TocKind';
import type { ViewPos } from '../ipc/types/ViewPos';
import { progressOf, resumedMessage } from '../reading-status';
import { alerts } from '../state/alerts.svelte';
import { files } from '../state/files.svelte';
import { toasts, type Toast } from '../state/toasts.svelte';
import { text } from '../strings/ko';
import { Bookmarks, type Screen } from './bookmarks.svelte';
import { chapterAt, destination, type Move } from './chapters';
import type { Found } from './found';
import { PositionSaver } from './position-saver';
import { BookSearch } from './search.svelte';

interface Options {
  book: number;
  /** 다시 연 것이면 앞의 세션. 위치를 저장하지 못했어도 보던 자리에서 연다. */
  resume: number | null;
  /** 책을 파일부터 다시 연다. `resume`은 지금 세션이다. */
  reopen: (book: number, resume: number | null) => void;
  /** 열지 못했거나 열지 않기로 해 서재로 돌아간다. */
  leave: () => void;
  screen: Screen;
  /** 자리를 옮기거나 글을 다시 만들기 전에, 화면이 아직 알리지 않은 자리를 알리게 한다. */
  flush: () => void;
  /** 페이지 모드인지. 조각을 다르게 나누면 쪽의 경계도 달라진다. */
  paged: () => boolean;
}

/** 책의 목차. 장이 거의 없는 책이면 글자 수로 나눈 부분이다. */
export interface Contents {
  kind: TocKind;
  items: TocItem[];
}

/** 앞의 책이 다 닫힌 때. 같은 책을 다시 열면 닫을 때 쓴 위치에서 열려야 한다. */
let previous: Promise<void> = Promise.resolve();
/** 앞의 책에서 읽은 것이 저장소에 다 들어간 때. 읽지 못하고 닫은 책은 기다리지 않는다. */
let written: Promise<void> = Promise.resolve();
/** 다 열리기 전에 닫은 책이 그 뒤에 열렸는지. 열렸으면 서재의 차례와 읽은 때가 바뀐다. */
let openedLate: Promise<boolean> = Promise.resolve(false);
/** 지금 열린 책의 위치를 보내는 것. */
let currentSaver: PositionSaver | null = null;

/** 지금 열린 책의 북마크. */
let currentBookmarks: Bookmarks | null = null;
/** 지금 열린 책. 인코딩과 줄 잇기를 바꾸는 중이면 기다린다. */
let currentBook: OpenBook | null = null;

/** 닫은 책의 마지막 위치가 서재 목록에 나올 때까지 기다린다. */
export async function lastBookWritten(): Promise<void> {
  // 화면을 바꾸면 새 화면이 먼저 만들어진다. 앞의 책이 닫기를 시작한 뒤에 본다.
  await Promise.resolve();
  await written;
}

/** 닫은 책이 닫은 뒤에 열렸으면 참이다. 한 번만 알린다. */
export async function lastBookOpenedLate(): Promise<boolean> {
  const late = openedLate;
  openedLate = Promise.resolve(false);
  return late;
}

/** 열린 책과 닫는 중인 책의 위치, 북마크, 고른 인코딩을 Rust에 다 보낼 때까지 기다린다. */
export async function positionsSent(): Promise<void> {
  await currentSaver?.finish();
  await currentBookmarks?.finish();
  await currentBook?.changesSent();
  await written;
}

/** 한 곳에 와서 다른 곳으로 건너뛸 때까지. */
interface Visit {
  /** 건너뛰어 왔고, 거기서 넘기거나 스크롤해 책의 끝에 닿은 적이 없다. */
  jumped: boolean;
  /** 앞서 알린 화면에 책의 마지막 글이 보였는지. 아직 알리지 않았으면 `null`이다. */
  atEnd: boolean | null;
}

/** 글을 다시 만드는 일 하나. */
interface Change {
  /** 이미 그렇게 읽고 있다. */
  isCurrent: () => boolean;
  send: () => Promise<SegmentAt>;
  apply: () => void;
  retry: () => void;
}

function isSamePlace(a: SegmentAt, b: SegmentAt | null): boolean {
  return a.segment.start === b?.segment.start && a.para === b.para && a.ch === b.ch;
}

/** 두 조각을 배치하면 쪽이 똑같이 나뉘는지. 제목은 본문과 모양이 다르다. */
function isLaidOutSame(a: Segment, b: Segment): boolean {
  return (
    a.start === b.start &&
    a.end === b.end &&
    a.paragraphs.every(({ heading }, i) => heading === b.paragraphs[i]?.heading)
  );
}

/** 그 자리의 원본 바이트. 문단의 처음은 정확하고, 문단 안에서는 글자 수의 비율로 어림한다. */
function byteNear({ segment, para, ch }: SegmentAt): number {
  const { b, t } = segment.paragraphs[para];
  const end = segment.paragraphs[para + 1]?.b ?? segment.end;
  return b + Math.floor(((end - b) * ch) / Math.max(1, t.length));
}

/** 읽기 화면에 열린 책. 화면 하나에 한 번만 쓴다. */
export class OpenBook {
  /** 읽을 수 있게 된 책. */
  ready = $state.raw<ReadyBook | null>(null);
  /** 어느 책에서 이어 읽을지 물을 후보. */
  candidates = $state.raw<Candidate[] | null>(null);
  /** 후보를 물을 때 골라 둘 책. `null`은 "새 책"이다. */
  picked: number | null = null;
  /** 지금 읽는 자리. 화면이 옮길 때마다 바뀐다. */
  at = $state.raw<SegmentAt | null>(null);
  /** 화면이 아니라 여기서 자리를 옮긴 횟수. 바뀌면 화면을 `at`에서 새로 그린다. */
  jumps = $state(0);
  /** 옮기지 않고 같은 끝을 새 조각으로 다시 편 횟수. 바뀌면 본문만 새로 그린다. */
  refits = $state(0);
  /** 작품에서 이 책 다음의 파일. 책의 마지막 조각을 펴거나 책의 끝에 닿아야 묻는다. */
  next = $state.raw<NextFile | null>(null);
  /**
   * 자리를 옮긴 뒤 그 글자를 화면의 어디에 둘지. 장이나 책의 끝으로 가면 `end`다. 화면이 자리를 알리면
   * `start`로 돌아간다. 그 뒤에 모드를 바꿔 화면을 새로 만들면 `at`은 화면 맨 위의 글자다.
   */
  landing: 'start' | 'end' = 'start';
  /** 목차, 북마크, 검색 결과로 옮겨 온 자리. 독자가 움직이거나 장이나 책의 끝으로 갔으면 `null`이다. */
  target: SegmentAt | null = null;
  /** 목차. 장 색인이 끝나기 전이면 `pending`, 만들지 못했으면 `failed`다. */
  toc = $state.raw<Contents | 'pending' | 'failed'>('pending');
  /** 지금 읽는 자리의 원본 바이트. */
  byte = $state(0);
  /** "원래 자리로" 돌아갈 곳의 원본 바이트. 멀리 옮긴 차례대로다. */
  returns = $state.raw<number[]>([]);
  /** 지금 읽는 인코딩의 이름. */
  encoding = $state('');
  /** 끊긴 줄을 이어 붙이는지. */
  unwrap = $state(true);
  /** 인코딩을 고르지 않았고 글자가 깨져 보일 것 같다. */
  suspect = $state(false);

  /** 책의 마지막 글이 화면에 보이는지. */
  atEnd = $state(false);
  /** 읽은 만큼. 장 색인이 끝나기 전에도 안다. */
  readonly progress = $derived(progressOf(this.byte, this.ready?.size ?? 0, this.atEnd));
  /** 지금 읽는 장의 번호. 모르거나 첫 장보다 앞이면 `null`이다. */
  readonly chapter = $derived(
    typeof this.toc === 'object' ? chapterAt(this.toc.items, this.byte) : null,
  );
  readonly chapterTitle = $derived(
    typeof this.toc === 'object' && this.chapter !== null
      ? this.toc.items[this.chapter].title
      : null,
  );

  /** 고른 검색 결과. 본문에서 강조한다. */
  found = $state.raw<Found | null>(null);
  readonly search = new BookSearch({
    session: () => this.#session!,
    byte: () => this.byte,
    go: ({ byte, match }) => void this.#goFound(byte, match),
    onclear: () => {
      this.found = null;
      this.#searchReturn = 0;
      // 앞의 결과로 옮기는 중이면 그만둔다. 늦게 끝나 화면을 옮기고 다시 강조하지 않게 한다.
      if (this.#finding === this.#goes) {
        this.#goes += 1;
        this.#heading = null;
      }
    },
    onerror: (reason, retry) => this.failed(reason, retry),
  });
  readonly bookmarks: Bookmarks;

  readonly #options: Options;
  readonly #events = openChannel<BookEvent>((event) => {
    // 응답보다 먼저 온 알림은 책이 보인 뒤에 다룬다.
    if (this.ready) this.#handle(event);
    else this.#early.push(event);
  });
  readonly #saver = new PositionSaver(
    async (at) => {
      const byte = await readerSavePosition(this.#session!, at);
      // 마지막 쪽에서 끝이 아닌 %가 잠깐 보이지 않게 함께 바꾼다.
      await this.#ended;
      if (at !== this.#landed) this.byte = byte;
    },
    (reason) => alerts.show(reason, { background: true }),
  );
  /** 마지막으로 시작한 열기나 고르기. 끝나야 닫을 세션을 안다. */
  #opening: Promise<void>;
  #early: BookEvent[] = [];
  /** 지금 읽는 책. 다른 책을 골랐거나 합쳤으면 열라고 한 책이 아니다. */
  #book: number;
  #session: number | null = null;
  /** Rust가 책을 열어 서재에 적었는지. 화면에 보이기 전에 닫았을 수 있다. */
  #opened = false;
  #closed = false;
  #askedNext = false;
  /** 책의 마지막 조각을 펴서 다음 파일을 미리 물었는지. */
  #preparedNext = false;
  /** 다음 파일을 물은 횟수와 마지막으로 물은 것. 앞서 물은 답은 버린다. */
  #nextAsks = 0;
  #asking: Promise<NextFile | null> = Promise.resolve(null);
  /** 자리를 옮긴 횟수. 응답을 기다리는 동안 또 옮기면 앞의 것은 그만둔다. */
  #goes = 0;
  /** 검색 결과로 옮기는 중이면 그것이 몇 번째로 옮긴 것인지. */
  #finding: number | null = null;
  /**
   * 장이나 책의 끝으로 왔으면 그 끝의 바이트. 화면 맨 위의 글자는 앞 장의 것일 수 있어, 독자가 움직이기
   * 전에는 여기서부터 센다.
   */
  #arrived: number | null = null;
  /**
   * 끝으로 옮기며 저장한 자리. 읽는 자리는 화면 맨 위의 글자라, 화면이 그것을 알릴 때까지 `byte`를 바꾸지
   * 않는다. 바꾸면 진행률이 끝까지 갔다가 되돌아온다(#41).
   */
  #landed: ViewPos | null = null;
  /**
   * 장 색인이 끝나기 전에 끝으로 왔으면 그때 받은 조각. 색인이 끝나면 장에서 나눠 쪽의 경계가 달라진다. 이
   * 조각에서 센 마지막 쪽의 첫 글자로 다시 열면 그 앞 쪽이 나올 수 있다. 장의 끝이면 장 뒤의 빈 줄을 지나
   * 다음 장의 제목까지 왔을 수도 있다(#183).
   */
  #earlyEnd: Segment | null = null;
  /** 마지막으로 알린 화면에 책의 마지막 글이 보이는지. */
  #ended: Promise<boolean> = Promise.resolve(false);
  /** 지금 보는 곳에 어떻게 왔는지. 건너뛸 때마다 새로 만든다. */
  #visit: Visit = { jumped: false, atEnd: null };
  /**
   * 건너뛰어 와서 책의 끝을 보는 중이면 그 끝. 결말만 보고 돌아갈 수 있어, 그대로 떠날 때만 다 읽은 것으로
   * 적는다.
   */
  #peeked: number | null = null;
  /** 옮기는 중이면 그 자리. 이어서 또 옮길 때 여기서부터 센다. */
  #heading: number | null = null;
  /** 인코딩이나 줄 잇기를 바꾸는 중이면 끝날 때. 그동안의 자리는 옛 글의 것이라 저장하지 않는다. */
  #changing: Promise<unknown> | null = null;
  /** 지금 인코딩을 적는 중이면 끝날 때. 뒤에 고른 것을 덮지 않게 기다린다. */
  #keeping: Promise<unknown> | null = null;
  /** 바꾸는 동안 화면이 알린 자리. 바꾸지 못했거나 그동안 책을 떠나면 저장한다. */
  #missed: SegmentAt | null = null;
  /** 바꾸는 동안 가려고 한 곳. `goes`는 몇 번째로 옮긴 것인지다. 책을 떠나면 `#missed`보다 먼저 쓴다. */
  #awaited: { goes: number; to: SeekTo } | null = null;
  /** 책이나 앱을 닫으려고 고른 것을 다 보내기를 기다린다. */
  #leaving = false;
  /** 목차를 물은 횟수. 옛 글의 목차가 늦게 오면 버린다. */
  #tocs = 0;
  /**
   * 이번 검색에서 떠난 자리가 `returns`에서 몇 번째인지. 0이면 아직 없다. 맨 뒤에 있는 동안에는 결과를 옮겨
   * 다녀도 더 쌓지 않아 "원래 자리로" 한 번에 돌아온다.
   */
  #searchReturn = 0;
  /**
   * 어디서 이어 읽는지 알리는 토스트. 읽던 장을 알아보는 동안에는 `waiting`이고, 알릴 것이 없거나 독자가 이미
   * 움직였으면 `null`이다.
   */
  #resumed: Toast | 'waiting' | null = null;
  /** 전에 다 읽은 책인지. 새 판이면 다 읽은 것은 옛 판이라 거짓이 된다. */
  #wasFinished = false;
  /** 위치가 저장되지 않는다는 알림을 치운다. 알리지 않았으면 `null`이다. */
  #dismissNotSaved: (() => void) | null = null;

  constructor(options: Options) {
    this.#options = options;
    this.#book = options.book;
    currentSaver = this.#saver;
    this.bookmarks = new Bookmarks({
      screen: options.screen,
      session: () => this.#session!,
      book: () => this.#book,
      onerror: (reason, retry) => this.failed(reason, retry),
    });
    currentBookmarks = this.bookmarks;
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    currentBook = this;
    // 화면을 바꿀 때 새 화면이 먼저 만들어지고 앞의 화면이 닫힌다. 앞의 책이 닫기를 시작한 뒤에 본다.
    this.#opening = Promise.resolve()
      .then(() => (this.#closed ? undefined : previous))
      .then(() => this.#open());
  }

  async #open(): Promise<void> {
    if (this.#closed) return;
    try {
      const result = await readerOpen(
        this.#options.book,
        this.#events.channel,
        this.#options.resume,
      );
      this.#session = result.session;
      this.#opened = result.type === 'ready';
      if (this.#closed) return;
      if (result.type === 'ready') this.#start(result);
      else this.#ask(result.candidates, result.candidates[0]?.book ?? null);
    } catch (reason) {
      this.#fail(reason);
    }
  }

  /** 후보에서 고른다. `null`은 "새 책"이다. */
  choose(pick: number | null): void {
    this.#opening = this.#choose(pick, this.candidates ?? []);
  }

  async #choose(pick: number | null, candidates: Candidate[]): Promise<void> {
    this.candidates = null;
    try {
      const ready = await readerChoose(this.#session!, pick);
      // 고르면 세션이 새로 생기고 앞의 번호는 없어진다.
      this.#session = ready.session;
      this.#opened = true;
      if (!this.#closed) this.#start(ready);
    } catch (reason) {
      // 파일이 바뀌었으면 후보도 다시 찾아야 한다. 나머지는 세션이 그대로라 다시 고를 수 있다.
      if (this.#closed || toAppError(reason).code === 'file_changed') return this.#fail(reason);
      this.#ask(candidates, pick);
      // 나중에 띄운 대화 상자가 위에 온다.
      await tick();
      const retry = () => this.choose(pick);
      alerts.show(reason, { ofBook: true, on: { retry, relocate: () => void files.pick() } });
    }
  }

  #ask(candidates: Candidate[], picked: number | null): void {
    this.picked = picked;
    this.candidates = candidates;
  }

  /** 파일부터 다시 연다. 열지 못했으면 그 전의 세션을 넘겨 보던 자리를 잃지 않는다. */
  #reopen = (): void => {
    this.#options.reopen(this.#book, this.#session ?? this.#options.resume);
  };

  /** 지금 읽는 책의 번호. */
  get id(): number {
    return this.#book;
  }

  /** `from`에서 이어지는 조각. 책의 끝이면 `null`이다. */
  segment(from: number, direction: Direction): Promise<Segment | null> {
    return readerSegment(this.#session!, from, direction);
  }

  /** 화면이 옮긴 자리를 적고 저장한다. `byReader`가 거짓이면 끝으로 온 뒤 독자가 움직이지 않은 것이다. */
  moved(at: SegmentAt, byReader = true): void {
    if (this.#closed) return;
    if (this.#changing) {
      this.#missed = at;
      return;
    }
    if (byReader) {
      this.#arrived = null;
      this.target = null;
    }
    this.#place(at);
  }

  /**
   * 화면에 마지막 글자까지 보이는 조각의 끝을 알린다. 없으면 `null`이다. 책의 마지막 글이면 다 읽은 것이다.
   * 자리를 옮기지 않고 창이나 글자 크기만 바뀌어도 부른다. `byReader`는 독자가 넘기거나 스크롤해 왔다는
   * 뜻이다.
   */
  seen(end: number | null, byReader: boolean): void {
    if (this.#closed || !this.ready) return;
    if (byReader) this.forgetResumed();
    const visit = this.#visit;
    // 앞의 답이 와야 건너뛴 뒤에 읽어서 왔는지 안다.
    const ended = this.#ended.then(() => this.#isEnd(end, byReader, visit));
    this.#ended = ended;
    void ended.then(async (atEnd) => {
      // 끝에서 돌아오면 새 자리의 %와 함께 바꾼다.
      if (!atEnd) await this.#saver.finish();
      if (ended === this.#ended) this.atEnd = atEnd;
    });
  }

  async #isEnd(end: number | null, byReader: boolean, visit: Visit): Promise<boolean> {
    // 창이나 글자 크기, 서랍 때문에 끝이 보이게 된 것은 읽어서 온 것이 아니다.
    const hasRead = !visit.jumped || (byReader && visit.atEnd === false);
    let isEnd: boolean;
    try {
      isEnd = end !== null && (await readerSeenEnd(this.#session!, end, hasRead));
    } catch {
      // 까닭은 Rust가 로그에 남겼고, 파일이 바뀐 것은 따로 알린다. 다음에 볼 때 다시 묻는다.
      return false;
    }
    if (isEnd && hasRead) visit.jumped = false;
    visit.atEnd = isEnd;
    if (visit === this.#visit) this.#peeked = isEnd && visit.jumped ? end : null;
    return isEnd;
  }

  /** 책의 끝으로 건너뛰어 와서 그대로 떠나면 다 읽은 것으로 적는다. */
  async #finishPeeked(): Promise<void> {
    await this.#ended;
    const end = this.#peeked;
    this.#peeked = null;
    if (end !== null) await readerSeenEnd(this.#session!, end, true).catch(() => {});
  }

  #place(at: SegmentAt): ViewPos {
    this.at = at;
    this.landing = 'start';
    const place = { seg: at.segment.start, para: at.para, ch: at.ch };
    this.#saver.save(place);
    return place;
  }

  /** 화면을 새로 만들었다. 끝으로 왔던 것이 아니라 지금 보이는 자리부터 센다. */
  forgetEnd(): void {
    this.#arrived = null;
  }

  /** 검색 결과로 옮기고 강조한다. */
  async #goFound(byte: number, match: string): Promise<void> {
    const at = await this.go({ byte }, { far: true, found: true });
    if (at) this.found = { at, text: match };
  }

  /**
   * 다음 파일을 물어 `next`에 두고 돌려준다. 없으면 `null`이다. 실패해도 `null`이고, 알린 뒤 다시
   * 시도하면 `retry`를 부른다. 답을 기다리는 동안 또 물었으면 나중에 물은 답을 돌려준다.
   */
  loadNext(retry: () => void = () => void this.loadNext()): Promise<NextFile | null> {
    this.#askedNext = true;
    return this.#askNext((reason) => this.failed(reason, retry));
  }

  #askNext(onerror: (reason: unknown) => void): Promise<NextFile | null> {
    this.#nextAsks += 1;
    this.#asking = this.#nextAnswer(this.#nextAsks, onerror);
    return this.#asking;
  }

  async #nextAnswer(mine: number, onerror: (reason: unknown) => void): Promise<NextFile | null> {
    try {
      const next = await readerNextFile(this.#session!);
      if (this.#closed) return null;
      // 그사이 다른 책에 합쳤을 수 있다. 앞의 답을 쓰면 다른 파일이 열린다.
      if (mine !== this.#nextAsks) return this.#asking;
      this.next = next;
      return next;
    } catch (reason) {
      if (mine !== this.#nextAsks) return this.#asking;
      onerror(reason);
      return null;
    }
  }

  /**
   * 책의 마지막 조각을 펴면 다음 파일을 미리 묻는다. 독자가 부른 것이 아니라 실패해도 알리지 않는다. 책의
   * 끝을 넘기면 `loadNext`가 다시 묻고 알린다.
   */
  async prepareNext(): Promise<void> {
    this.#preparedNext = true;
    // 까닭은 Rust가 로그에 남긴다. 앞서 받은 답이 있으면 그대로 둔다.
    await this.#askNext(() => {});
  }

  /**
   * 자리를 옮긴다. 목차, 검색 결과, 북마크를 골라 멀리 갈 때는 `far`를 넘긴다. 그러면 떠난 자리를
   * 남겨 "원래 자리로" 돌아올 수 있다. `found`는 검색 결과라는 뜻이다. 이미 보이면 화면을 옮기지 않는다.
   *
   * 옮긴 자리를 돌려준다. 그사이 또 옮겼거나 옮기지 못했으면 `null`이다.
   */
  async go(
    to: SeekTo,
    options: { far?: boolean; found?: boolean; landing?: 'start' | 'end' } = {},
  ): Promise<SegmentAt | null> {
    this.#goes += 1;
    const mine = this.#goes;
    const heading = this.#byteOf(to);
    this.#heading = heading;
    this.#finding = options.found ? mine : null;
    try {
      if (this.#changing) {
        // 장의 번호는 옛 목차의 것이다.
        if (typeof to === 'object') to = { byte: heading };
        this.#awaited = { goes: mine, to };
        await this.#changing;
      }
      const indexed = typeof this.toc === 'object';
      const at = await readerSeek(this.#session!, to);
      if (options.far && !this.#closed && mine === this.#goes) {
        this.#options.flush();
        await this.#saver.finish();
      }
      if (this.#closed || mine !== this.#goes) return null;
      if (options.found && this.#options.screen.shows(at, true)) {
        this.#heading = null;
        this.target = at;
        return at;
      }
      if (options.far) this.#leave(at, options.found ?? false);
      this.#heading = null;
      const place = this.#place(at);
      this.landing = options.landing ?? 'start';
      const toEnd = this.landing === 'end';
      this.target = toEnd ? null : at;
      this.#landed = toEnd ? place : null;
      this.#arrived = toEnd ? heading : null;
      this.#earlyEnd = toEnd && !indexed ? at.segment : null;
      // `atEnd`는 새 화면이 알린 뒤에 바뀐다. 먼저 내리면 마지막 화면 안에서 옮길 때 %가 깜박인다.
      if (!toEnd) this.byte = heading;
      this.#visit = { jumped: true, atEnd: null };
      this.#peeked = null;
      this.forgetResumed();
      this.jumps += 1;
      // 기다리는 동안 색인이 끝났을 수 있다.
      if (typeof this.toc === 'object') void this.#refitEnd();
      return at;
    } catch (reason) {
      if (mine === this.#goes) this.#heading = null;
      // 그만둔 이동이라 다시 시도할 것이 없다.
      else if (options.found) return null;
      const retry = () =>
        options.found ? this.search.pick(this.search.picked ?? 0) : void this.go(to, options);
      this.failed(reason, retry);
      return null;
    }
  }

  /**
   * 색인 전에 끝으로 와서 그대로 있으면, 장에서 나눈 조각으로 같은 끝을 다시 편다. 스크롤 모드에서 책의 끝은
   * 그대로 둔다. 마지막 화면에 장 제목이 있으면 위 여백 때문에 저장한 자리가 한 줄쯤 다를 수 있지만, 다시 열면
   * 같은 화면이 나온다.
   */
  async #refitEnd(): Promise<void> {
    const early = this.#earlyEnd;
    const end = this.#arrived;
    if (!early || end === null) return;
    const ofBook = end === this.ready!.size;
    if (ofBook && !this.#options.paged()) return;
    try {
      const at = await readerSeek(this.#session!, ofBook ? 'end' : { byte: end });
      if (this.#closed || this.#changing || this.#heading !== null) return;
      // 강조한 검색 결과를 화면에서 밀어내지 않는다.
      if (this.found) return;
      // 기다리는 동안 독자가 움직였으면 그 자리를 지킨다. 스크롤은 멈춘 뒤에 알리므로 먼저 알리게 한다.
      this.#options.flush();
      if (early !== this.#earlyEnd || this.#arrived === null) return;
      this.#earlyEnd = null;
      if (isLaidOutSame(at.segment, early)) return;
      this.#landed = this.#place(at);
      this.landing = 'end';
      this.refits += 1;
    } catch {
      // 보던 쪽은 그대로 읽을 수 있다. 책을 떠날 때 `keepEnd`가 끝을 저장한다.
    }
  }

  /**
   * 색인이 끝나기 전에 책의 끝으로 와서 그대로 떠나면, 쪽의 첫 글자 대신 책의 끝을 저장한다. 다시 열 때 조각이
   * 어떻게 나뉘어도 마지막 쪽이 나온다. 떠나기 바로 전에 부른다.
   */
  keepEnd(): void {
    if (!this.#earlyEnd || !this.#landed || this.#changing || !this.#options.paged()) return;
    if (this.#arrived === this.ready!.size) this.#saver.save(this.#landed);
  }

  /** 고를 수 있는 인코딩과 첫 몇 줄. */
  previews(): Promise<EncodingPreview[]> {
    return readerEncodingPreview(this.#session!);
  }

  /** 인코딩을 바꾼다. 바꿨으면 참이다. */
  async setEncoding(encoding: string): Promise<boolean> {
    const done = await this.#change({
      isCurrent: () => encoding === this.encoding,
      send: () => readerSetEncoding(this.#session!, encoding),
      apply: () => (this.encoding = encoding),
      retry: () => void this.setEncoding(encoding),
    });
    if (done) this.suspect = false;
    return done;
  }

  /** 끊긴 줄을 이어 붙일지 바꾼다. 바꿨으면 참이다. */
  setUnwrap(unwrap: boolean): Promise<boolean> {
    return this.#change({
      isCurrent: () => unwrap === this.unwrap,
      send: () => readerSetUnwrap(this.#session!, unwrap),
      apply: () => (this.unwrap = unwrap),
      retry: () => void this.setUnwrap(unwrap),
    });
  }

  /** 지금 인코딩이 맞다고 적어 다시 묻지 않게 한다. 적지 못하면 다음에 열 때 한 번 더 묻는다. */
  keepEncoding(): void {
    this.suspect = false;
    if (this.#changing) {
      void this.#changing.then(() => this.keepEncoding());
      return;
    }
    this.#keeping = readerSetEncoding(this.#session!, this.encoding).catch(() => {});
  }

  /** 지금 쓰는 것을 고른 것으로 적는다. 글이 그대로라 화면과 검색 결과를 두고, 옮기던 것도 막지 않는다. */
  async #keep(send: () => Promise<unknown>, retry: () => void): Promise<boolean> {
    try {
      const sent = send();
      this.#keeping = sent.catch(() => {});
      await sent;
      return true;
    } catch (reason) {
      this.failed(reason, retry);
      return false;
    }
  }

  /** 글을 다시 만들고 같은 원본 바이트에서 화면을 새로 그린다. 이어서 바꾸면 차례대로 한다. */
  async #change({ isCurrent, send, apply, retry }: Change): Promise<boolean> {
    while (this.#changing) await this.#changing;
    if (isCurrent()) return this.#keep(send, retry);
    // 옮기는 중이던 것은 옛 글의 자리로 가므로 그만둔다.
    this.#goes += 1;
    this.#heading = null;
    this.#options.flush();
    const work = async () => {
      await this.#saver.finish();
      await this.bookmarks.finish();
      await this.#keeping;
      return send();
    };
    const sent = work();
    this.#changing = sent.catch(() => {});
    try {
      const at = await sent;
      this.#changing = null;
      apply();
      if (this.#closed || this.#leaving) await this.#saveMissed(true);
      if (this.#closed) return false;
      this.at = at;
      this.landing = 'start';
      this.target = null;
      this.#arrived = null;
      this.toc = 'pending';
      this.forgetResumed();
      this.jumps += 1;
      // 옛 글에서 찾은 것이다. Rust도 하던 검색을 끊었다.
      this.search.clear();
      void this.#loadToc();
      void this.bookmarks.load();
      return true;
    } catch (reason) {
      this.#changing = null;
      if (this.#closed || this.#leaving) await this.#saveMissed(false);
      else if (this.#missed) this.moved(this.#missed);
      this.failed(reason, retry);
      return false;
    } finally {
      this.#missed = null;
      this.#awaited = null;
    }
  }

  /** 바꾸는 동안 옮긴 자리를 떠나기 전에 저장한다. 닫는 쪽이 이 저장까지 기다린다. */
  async #saveMissed(changed: boolean): Promise<void> {
    const saving = this.#savePlace(changed).catch(() => {
      // 떠나는 중이라 알릴 화면이 없다. 바꾸기 전에 저장한 자리가 남는다.
    });
    this.#changing = saving;
    await saving;
    this.#changing = null;
  }

  async #savePlace(changed: boolean): Promise<void> {
    const at = this.#missed;
    let place: SegmentAt;
    if (this.#awaited?.goes === this.#goes) {
      place = await readerSeek(this.#session!, this.#awaited.to);
    } else if (!at || isSamePlace(at, this.at)) {
      return;
    } else {
      // 바꿨으면 옛 글에서 넘긴 자리를 새 글에서 찾는다.
      place = changed ? await readerSeek(this.#session!, { byte: byteNear(at) }) : at;
    }
    this.#saver.save({ seg: place.segment.start, para: place.para, ch: place.ch });
    await this.#saver.finish();
  }

  /** 책이나 앱을 닫기 전에, 고른 것을 Rust에 다 보낼 때까지 기다린다. 닫은 세션에는 쓸 수 없다. */
  async changesSent(): Promise<void> {
    this.#leaving = true;
    // 이어서 고른 것은 앞의 것이 끝나면 바로 시작한다.
    while (this.#changing) await this.#changing;
    await this.#keeping;
    await this.#finishPeeked();
  }

  /** 글을 다시 만드는 중이다. 지금 보이는 자리에 북마크를 넣을 수 없다. */
  get changing(): boolean {
    return this.#changing !== null;
  }

  /** `at`으로 떠나기 전의 자리를 쌓는다. */
  #leave(at: SegmentAt, found: boolean): void {
    if (found && this.#searchReturn > 0 && this.returns.length === this.#searchReturn) return;
    this.#searchReturn = 0;
    if (this.#options.screen.shows(at)) return;
    this.returns = [...this.returns, this.byte];
    if (found) this.#searchReturn = this.returns.length;
  }

  #byteOf(to: SeekTo): number {
    if (to === 'start') return 0;
    if (to === 'end') return this.ready!.size;
    if ('byte' in to) return to.byte;
    return typeof this.toc === 'object' ? (this.toc.items[to.chapter]?.byte ?? 0) : 0;
  }

  /** 화면이 알린 자리의 문단. `byte`는 저장한 뒤에 바뀌므로 바로 이어 누르면 아직 앞의 자리다. */
  #seen(): number {
    const { segment, para } = this.at!;
    return segment.paragraphs[para]?.b ?? this.byte;
  }

  /** 장이나 책의 처음과 끝, 앞뒤 장으로 옮기거나 원래 자리로 돌아간다. 갈 곳이 없으면 그대로다. */
  move(move: Move): void {
    if (!this.ready) return;
    if (move === 'back') {
      const byte = this.returns.at(-1);
      if (byte === undefined) return;
      this.returns = this.returns.slice(0, -1);
      this.#searchReturn = 0;
      void this.go({ byte });
      return;
    }
    this.#options.flush();
    const items = typeof this.toc === 'object' ? this.toc.items : [];
    const to = destination(move, items, this.#heading ?? this.#arrived ?? this.#seen());
    const landing = move === 'chapter_end' || move === 'book_end' ? 'end' : 'start';
    if (to !== null) void this.go(to, { landing });
  }

  /** 읽는 중에 난 오류를 알린다. */
  failed(reason: unknown, retry: () => void): void {
    if (this.#closed) return;
    alerts.show(reason, { ofBook: true, on: { retry, reopen: this.#reopen } });
  }

  /** 마지막 위치를 저장하고 닫는다. 화면이 사라질 때 부른다. */
  close(): void {
    this.#closed = true;
    if (currentSaver === this.#saver) currentSaver = null;
    if (currentBookmarks === this.bookmarks) currentBookmarks = null;
    if (currentBook === this) currentBook = null;
    this.#events.close();
    this.search.cancel();
    this.#resumed = null;
    toasts.clear();
    this.#dismissNotSaved?.();
    previous = this.#opening.then(async () => {
      if (this.#session === null) return;
      await this.#saver.finish();
      await this.bookmarks.finish();
      await this.changesSent();
      // 닫지 못해도 할 수 있는 일이 없고, 다음 책은 열려야 한다.
      await readerClose(this.#session).catch(() => {});
    });
    if (this.ready) written = previous;
    else openedLate = previous.then(() => this.#opened);
  }

  #start(ready: ReadyBook): void {
    this.#book = ready.book;
    this.at = ready.start;
    this.byte = ready.byte;
    this.encoding = ready.encoding;
    this.unwrap = ready.unwrap ?? true;
    this.suspect = ready.suspect ?? false;
    this.ready = ready;
    this.#resumed = 'waiting';
    this.#wasFinished = ready.resumed?.finished ?? false;
    void this.#loadToc();
    void this.bookmarks.load();
    for (const event of this.#early.splice(0)) this.#handle(event);
  }

  async #loadToc(): Promise<void> {
    this.#tocs += 1;
    const mine = this.#tocs;
    try {
      const toc = await readerToc(this.#session!);
      if (mine !== this.#tocs) return;
      if (toc.type !== 'ready') return this.#tellResumed();
      this.toc = { kind: toc.kind, items: toc.items };
      this.#tellResumed();
      void this.#refitEnd();
    } catch {
      // 까닭은 Rust가 로그에 남겼다. 읽는 데는 지장이 없다.
      if (mine !== this.#tocs) return;
      this.#tocFailed();
      this.#tellResumed();
    }
  }

  /** 어디서 이어 읽는지 한 번 알린다. 장 색인이 아직 없으면 기다리지 않고 장 이름을 뺀다. */
  #tellResumed(): void {
    if (this.#resumed !== 'waiting') return;
    this.#resumed = null;
    const { resumed, ...ready } = this.ready!;
    const last = resumed && { ...resumed, finished: this.#wasFinished };
    const message = resumedMessage({ ...ready, resumed: last }, this.chapterTitle);
    if (!message) return;
    this.#resumed = {
      message,
      action: {
        label: text('resumed.restart'),
        run: () => void this.go('start', { far: true }),
      },
      passing: true,
    };
    toasts.show(this.#resumed);
  }

  /** 독자가 움직였거나 다른 책이 됐으면 어디서 이어 읽는지 더 알리지 않는다. */
  forgetResumed(): void {
    if (this.#resumed && this.#resumed !== 'waiting') toasts.close(this.#resumed);
    this.#resumed = null;
  }

  /** 다 읽은 것은 옛 판이다. 새 판의 알림을 닫은 뒤에 "다 읽음"이 나오지 않게 한다. */
  #resumedOldEdition(): void {
    this.#wasFinished = false;
    // 아직 알리지 않았으면 장 이름을 안 뒤에 알린다.
    if (!this.#resumed || this.#resumed === 'waiting') return;
    this.forgetResumed();
    this.#resumed = 'waiting';
    this.#tellResumed();
  }

  #tocFailed(): void {
    if (this.toc === 'pending') this.toc = 'failed';
  }

  #fail(reason: unknown): void {
    if (this.#closed) return;
    this.#options.leave();
    const reopen = this.#reopen;
    // 옮긴 파일을 다시 고르면 앞부분이 같은 책을 찾아 읽던 곳에서 열린다.
    const relocate = () => void files.pick();
    alerts.show(reason, { ofBook: true, on: { retry: reopen, reopen, relocate } });
  }

  #handle(event: BookEvent): void {
    switch (event.type) {
      case 'identity':
        // 다른 책에 합쳤으면 작품의 다른 자리일 수 있다. 새 답이 오기 전에 앞의 답으로 다른 파일을 열지 않게 한다.
        if (event.book !== this.#book) this.next = null;
        this.#book = event.book;
        if (this.#askedNext) void this.loadNext();
        else if (this.#preparedNext) void this.prepareNext();
        if (event.kind === 'new_edition') {
          toasts.show({
            message: text('edition.new'),
            action: {
              label: text('edition.restart'),
              run: () => void this.go('start', { far: true }),
            },
          });
          this.#resumedOldEdition();
        } else if (event.kind === 'merged') {
          this.forgetResumed();
          void this.bookmarks.load();
          if (event.saved_byte !== null) void this.#offer(event.saved_byte);
        }
        return;
      case 'bookmarks_changed':
        void this.bookmarks.load();
        return;
      case 'left_work':
        toasts.show({
          message: text('left_work.message', {
            work: event.work_title,
            title: event.title,
            kept: event.kept_in_title,
          }),
          stays: true,
        });
        return;
      case 'file_changed':
        this.#tocFailed();
        alerts.show(
          { code: 'file_changed', retry: false },
          { ofBook: true, on: { reopen: this.#reopen } },
        );
        return;
      case 'position_not_saved':
        this.#dismissNotSaved = alerts.showPositionNotSaved(this.#reopen);
        return;
      case 'job_failed':
        this.#tocFailed();
        // 같은 실패를 두 번 알리지 않는다.
        if (this.#dismissNotSaved) return;
        alerts.show({ code: event.code, retry: false }, { background: true });
        return;
      case 'index_ready':
        void this.#loadToc();
        return;
      case 'index_progress':
    }
  }

  /** 합친 책에서 읽던 곳이 지금 보이는 곳과 다르면 갈 수 있게 한다. */
  async #offer(byte: number): Promise<void> {
    try {
      const at = await readerSeek(this.#session!, { byte });
      if (this.#closed || this.#options.screen.shows(at)) return;
      toasts.show({
        message: text('merged.elsewhere'),
        action: { label: text('merged.go'), run: () => void this.go({ byte }, { far: true }) },
      });
    } catch (reason) {
      this.failed(reason, () => void this.#offer(byte));
    }
  }
}
