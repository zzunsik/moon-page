import { alerts } from './alerts.svelte';

/** 서재에서 들어가 있는 칸. */
export interface Entered {
  /** 칸의 이름(`entryKey`). */
  key: string;
  /** 들어갈 때 창의 위쪽에서 칸까지(px). 나오면 칸을 이 자리에 다시 둔다. */
  top: number;
}

/** 서재. `path`는 바깥부터 차례로 들어간 칸이고, 비었으면 모든 책을 보인다. */
type Shelf = { name: 'library'; path: readonly Entered[] };

/** 창에 보일 화면. 창에는 한 번에 화면 하나만 있다. */
export type View = Shelf | { name: 'reader'; bookId: number; resume: number | null };

/** 지금 보이는 화면. 화면은 둘뿐이라 라우터를 쓰지 않는다(docs/architecture.md 2.4절). */
class CurrentView {
  current = $state.raw<View>({ name: 'library', path: [] });
  /** 책을 닫으면 돌아올 자리. */
  #shelf: Shelf = { name: 'library', path: [] };
  /** 읽기 화면에서 마지막으로 연 책. 서재로 돌아오면 초점을 여기에 둔다. */
  lastBook: number | null = null;
  #leaving: (() => void) | null = null;

  /** 지금 화면이 다른 화면으로 바뀌기 바로 전에 한 번 부른다. 화면이 아직 남아 있을 때 할 일을 넘긴다. */
  beforeLeave(run: () => void): void {
    this.#leaving = run;
  }

  /** 화면을 바꾸지 않고, 화면이 아직 알리지 않은 것을 지금 알리게 한다. */
  flush(): void {
    this.#leaving?.();
  }

  #change(next: View): void {
    const leaving = this.#leaving;
    this.#leaving = null;
    leaving?.();
    this.current = next;
  }

  /**
   * 책을 읽던 곳에서 연다. 열지 못하면 읽기 화면이 알리고 서재로 돌아온다.
   * 이미 읽고 있는 책이면 그대로 둔다.
   */
  openBook = (bookId: number): void => {
    const { current } = this;
    if (current.name === 'reader' && current.bookId === bookId) return;
    this.reopen(bookId);
  };

  /** 읽고 있는 책이어도 파일부터 다시 연다. `resume`은 보던 자리를 이을 앞의 세션이다. */
  reopen = (bookId: number, resume: number | null = null): void => {
    alerts.clearForBook();
    this.#change({ name: 'reader', bookId, resume });
  };

  /** 책을 연 자리로 돌아간다. 작품이나 묶음 안에서 열었으면 그 안이다. */
  showLibrary = (): void => {
    this.#change(this.#shelf);
  };

  /** 서재의 칸 안으로 들어간다. */
  enter(entry: Entered): void {
    this.#move([...this.#shelf.path, entry]);
  }

  /** 들어간 칸에서 밖의 `depth`개만 남기고 나온다. */
  leaveTo(depth: number): void {
    this.#move(this.#shelf.path.slice(0, depth));
  }

  #move(path: readonly Entered[]): void {
    this.#shelf = { name: 'library', path };
    if (this.current.name === 'library') this.current = this.#shelf;
  }
}

export const view = new CurrentView();
