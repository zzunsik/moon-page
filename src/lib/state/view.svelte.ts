/** 지금 보이는 화면. */
export type View = { name: 'library' } | { name: 'reader'; bookId: number };

/** 화면 전환은 여기서만 한다. */
class ViewState {
  current = $state.raw<View>({ name: 'library' });

  openBook(bookId: number): void {
    this.current = { name: 'reader', bookId };
  }

  showLibrary(): void {
    this.current = { name: 'library' };
  }
}

export const view = new ViewState();
