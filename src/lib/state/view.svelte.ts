/** 창에 보일 화면. 창에는 한 번에 화면 하나만 있다. */
export type Screen = { name: 'library' } | { name: 'reader'; bookId: number };

class View {
  current = $state.raw<Screen>({ name: 'library' });

  /** 책을 읽던 곳에서 연다. 열지 못하면 읽기 화면이 알리고 서재로 돌아온다. */
  openBook(bookId: number): void {
    this.current = { name: 'reader', bookId };
  }

  showLibrary(): void {
    this.current = { name: 'library' };
  }
}

export const view = new View();
