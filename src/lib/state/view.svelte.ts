export type View = { name: 'library' } | { name: 'reader'; bookId: number };

/** 지금 보이는 화면. 화면은 둘뿐이라 라우터를 쓰지 않는다(docs/architecture.md 2.4절). */
class CurrentView {
  current = $state.raw<View>({ name: 'library' });

  openBook = (bookId: number): void => {
    this.current = { name: 'reader', bookId };
  };

  showLibrary = (): void => {
    this.current = { name: 'library' };
  };
}

export const view = new CurrentView();
