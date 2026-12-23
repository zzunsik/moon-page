import { tick } from 'svelte';
import { bookmarkAdd, bookmarkList, bookmarkRemove, readerPlaces } from '../ipc/commands';
import type { Bookmark } from '../ipc/types/Bookmark';
import type { Segment } from '../ipc/types/Segment';
import type { SegmentAt } from '../ipc/types/SegmentAt';
import type { ViewPos } from '../ipc/types/ViewPos';

/** 본문을 보이는 화면. */
export interface Screen {
  /** 그 자리가 지금 화면에 보이는지. `whole`이면 줄이 잘리지 않고 다 보여야 한다. */
  shows: (at: SegmentAt, whole?: boolean) => boolean;
  /** 화면 맨 위의 글자. 화면이 없으면 `null`이다. */
  top: () => SegmentAt | null;
  /** 지금 화면에 걸친 조각. */
  segments: () => Segment[];
}

interface Options {
  screen: Screen;
  session: () => number;
  /** 지금 읽는 책. 합치면 바뀐다. */
  book: () => number;
  onerror: (reason: unknown, retry: () => void) => void;
}

/** 열린 책의 북마크. 저장은 Rust가 하고 여기에는 돌아온 값만 둔다. */
export class Bookmarks {
  /** 책에 나오는 차례다. 아직 받지 못했으면 `null`이다. */
  items = $state.raw<readonly Bookmark[] | null>(null);
  /** 지금 화면에 보이는 맨 앞의 북마크. */
  visible = $state.raw<Bookmark | null>(null);

  readonly #options: Options;
  /** 앞의 일이 끝난 뒤에 다음 일을 한다. 이어서 눌러도 누른 차례대로 켜고 끈다. */
  #queue: Promise<void> = Promise.resolve();
  #checking: Promise<void> = Promise.resolve();
  #checks = 0;
  /** 조각 안의 북마크가 있는 자리. 원본 바이트로 찾는다. */
  readonly #places = new WeakMap<Segment, Record<number, ViewPos>>();

  constructor(options: Options) {
    this.#options = options;
  }

  /** 목록을 받는다. 책을 합친 뒤에도 부른다. */
  load(): Promise<void> {
    return this.#run(async () => {
      this.items = await bookmarkList(this.#options.book());
    });
  }

  /** 보이는 북마크가 있으면 그것을 지우고, 없으면 화면 맨 위의 글자에 더한다. */
  toggle(): Promise<'added' | 'removed' | null> {
    const { screen, session } = this.#options;
    const at = screen.top();
    if (!at) return Promise.resolve(null);
    const seen = this.#shownNow();
    const pos = { seg: at.segment.start, para: at.para, ch: at.ch };
    let done: 'added' | 'removed' | null = null;
    const work = async () => {
      await this.#checking;
      const now = screen.top();
      const same = now?.segment === at.segment && now.para === at.para && now.ch === at.ch;
      // 기다리는 동안 쪽을 넘겼으면 누를 때 보이던 것과, 그 뒤에 같은 자리에 넣은 것을 따른다.
      const shown = same ? this.visible : await this.#left(seen, at);
      if (shown) {
        await this.#remove(shown);
        done = 'removed';
      } else {
        const added = await bookmarkAdd(session(), pos);
        this.#placesIn(at.segment)[added.byte] = pos;
        done = 'added';
        if (this.items) {
          const others = this.items.filter(({ id }) => id !== added.id);
          this.items = [...others, added].sort((a, b) => a.byte - b.byte);
        } else {
          // 책을 열 때 목록을 받지 못했다. 넣은 것 하나만 있는 것처럼 보이지 않게 다시 받는다.
          this.items = await bookmarkList(this.#options.book());
        }
      }
      await this.check();
    };
    return this.#run(work).then(() => done);
  }

  remove(bookmark: Bookmark): Promise<void> {
    return this.#run(async () => {
      await this.#remove(bookmark);
      await this.check();
    });
  }

  /** 시작한 일이 다 끝날 때까지 기다린다. */
  finish(): Promise<void> {
    return this.#queue;
  }

  /** 보이는 북마크를 다시 찾는다. 화면이나 목록이 바뀐 뒤에 부른다. */
  check(): Promise<void> {
    this.#checking = this.#check();
    return this.#checking;
  }

  async #check(): Promise<void> {
    this.#checks += 1;
    const mine = this.#checks;
    // 화면을 새로 그린 뒤에 본다.
    await tick();
    const shown = this.#options.screen.segments();
    try {
      await Promise.all(shown.map((segment) => this.#locate(segment)));
    } catch {
      // 원본이 바뀌었으면 따로 알림이 온다. 표시만 켜지 않는다.
    }
    if (mine !== this.#checks) return;
    this.visible = this.items?.find((each) => this.#isShown(each, shown)) ?? null;
  }

  #isShown({ byte }: Bookmark, segments: Segment[]): boolean {
    return segments.some((segment) => {
      const at = this.#places.get(segment)?.[byte];
      return at && this.#options.screen.shows({ segment, para: at.para, ch: at.ch });
    });
  }

  /** 지금 화면에 보이는 북마크. 자리를 아직 묻지 않은 것은 빠진다. */
  #shownNow(): readonly Bookmark[] {
    const segments = this.#options.screen.segments();
    return (this.items ?? []).filter((each) => this.#isShown(each, segments));
  }

  /** `seen`과 `at`에 있는 북마크 가운데 아직 남은 맨 앞의 것. */
  async #left(seen: readonly Bookmark[], at: SegmentAt): Promise<Bookmark | null> {
    // 자리를 묻지 못해도 누를 때 보이던 것은 안다.
    await this.#locate(at.segment).catch(() => {});
    const places = this.#placesIn(at.segment);
    const found = this.items?.find(({ id, byte }) => {
      const place = places[byte];
      return (place?.para === at.para && place.ch === at.ch) || seen.some((each) => each.id === id);
    });
    return found ?? null;
  }

  /** 바이트를 조각 안의 자리로 바꾸는 일은 인코딩을 아는 Rust가 한다. */
  async #locate(segment: Segment): Promise<void> {
    const places = this.#placesIn(segment);
    const bytes = (this.items ?? [])
      .map(({ byte }) => byte)
      .filter((byte) => byte >= segment.start && byte < segment.end && !(byte in places));
    if (bytes.length === 0) return;
    const found = await readerPlaces(this.#options.session(), segment.start, bytes);
    found.forEach((at, i) => (places[bytes[i]] = at));
  }

  #placesIn(segment: Segment): Record<number, ViewPos> {
    const known = this.#places.get(segment) ?? {};
    this.#places.set(segment, known);
    return known;
  }

  async #remove(bookmark: Bookmark): Promise<void> {
    await bookmarkRemove(bookmark.id);
    this.items = (this.items ?? []).filter(({ id }) => id !== bookmark.id);
  }

  #run(work: () => Promise<void>): Promise<void> {
    this.#queue = this.#queue
      .then(work)
      .catch((reason) => this.#options.onerror(reason, () => void this.#run(work)));
    return this.#queue;
  }
}
