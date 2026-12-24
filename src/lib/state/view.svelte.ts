import { alerts } from './alerts.svelte';

/** 창에 보일 화면. 창에는 한 번에 화면 하나만 있다. */
export type View = { name: 'library' } | { name: 'reader'; bookId: number; resume: number | null };

/** 지금 보이는 화면. 화면은 둘뿐이라 라우터를 쓰지 않는다(docs/architecture.md 2.4절). */
class CurrentView {
  current = $state.raw<View>({ name: 'library' });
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

  showLibrary = (): void => {
    this.#change({ name: 'library' });
  };
}

export const view = new CurrentView();
