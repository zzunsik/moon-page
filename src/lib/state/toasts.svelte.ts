export interface Toast {
  message: string;
  /** 있으면 닫을 때까지 남는다(docs/DESIGN.md 8장). */
  action?: { label: string; run: () => void };
  /** 행동 단추가 없어도 닫을 때까지 남긴다. 다시 볼 수 없는 내용일 때 쓴다. */
  stays?: boolean;
}

/** 창 아래의 알림. 오래된 것부터 하나씩 보인다. */
class Toasts {
  queue = $state.raw<Toast[]>([]);

  show(toast: Toast): void {
    this.queue = [...this.queue, toast];
  }

  close(toast: Toast): void {
    this.queue = this.queue.filter((each) => each !== toast);
  }

  /** 읽던 책을 닫으면 그 책에 관한 알림의 단추는 할 일이 없다. */
  clear(): void {
    this.queue = [];
  }
}

export const toasts = new Toasts();
