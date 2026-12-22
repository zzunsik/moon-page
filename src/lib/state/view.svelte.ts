/** 창에 보일 화면. 창에는 한 번에 화면 하나만 있다. */
export type View = { name: 'library' } | { name: 'reader'; bookId: number };

/** 지금 보이는 화면. 화면은 둘뿐이라 라우터를 쓰지 않는다(docs/architecture.md 2.4절). */
class CurrentView {
  current = $state.raw<View>({ name: 'library' });

  /**
   * 책을 읽던 곳에서 연다. 열지 못하면 읽기 화면이 알리고 서재로 돌아온다.
   * 이미 읽고 있는 책이면 그대로 둔다.
   */
  openBook = (bookId: number): void => {
    const { current } = this;
    if (current.name === 'reader' && current.bookId === bookId) return;
    this.reopen(bookId);
  };

  /** 읽고 있는 책이어도 파일부터 다시 연다. */
  reopen = (bookId: number): void => {
    this.current = { name: 'reader', bookId };
  };

  showLibrary = (): void => {
    this.current = { name: 'library' };
  };
}

export const view = new CurrentView();
