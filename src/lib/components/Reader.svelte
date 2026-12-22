<!-- 읽기 화면의 자리. 책을 열어 첫 조각만 보인다. 조각 이어 그리기와 위치 저장은 #30이 만든다. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { openChannel } from '../ipc/channels';
  import { readerChoose, readerClose, readerOpen } from '../ipc/commands';
  import type { BookEvent } from '../ipc/types/BookEvent';
  import type { ReadyBook } from '../ipc/types/ReadyBook';
  import { alerts } from '../state/alerts.svelte';
  import { files } from '../state/files.svelte';
  import { view } from '../state/view.svelte';
  import { text } from '../strings/ko';
  import Button from './Button.svelte';

  let { bookId }: { bookId: number } = $props();

  let book = $state.raw<ReadyBook>();

  async function open(id: number): Promise<ReadyBook> {
    const { channel } = openChannel<BookEvent>(() => {});
    const opened = await readerOpen(id, channel);
    // 후보 고르기 화면이 생길 때까지는 다른 책의 기록을 건드리지 않는 "새 책"으로 연다.
    return opened.type === 'ready' ? opened : readerChoose(opened.session, null);
  }

  onMount(() => {
    const id = bookId;
    let left = false;
    const close = ({ session }: ReadyBook) => void readerClose(session).catch(() => {});

    open(id).then(
      (ready) => {
        if (left) close(ready);
        else book = ready;
      },
      (reason) => {
        if (left) return;
        const again = () => view.openBook(id);
        // 옮긴 파일을 다시 고르면 앞부분이 같은 책을 찾아 읽던 곳에서 열린다.
        const relocate = () => void files.pick();
        alerts.show(reason, { on: { retry: again, reopen: again, relocate } });
        view.showLibrary();
      },
    );

    return () => {
      left = true;
      if (book) close(book);
    };
  });
</script>

<article aria-busy={!book}>
  <Button kind="ghost" onclick={view.showLibrary}>{text('reader.back')}</Button>
  {#if book}
    <h1>{book.title}</h1>
    {#each book.start.segment.paragraphs as { b, t } (b)}
      <p>{t}</p>
    {/each}
  {/if}
</article>

<style>
  article {
    box-sizing: border-box;
    max-width: 38em;
    padding: var(--space-32);
    margin: 0 auto;
    font-family: var(--font-body);
  }

  article > :global(button) {
    font-family: var(--font-ui);
  }

  h1 {
    margin: var(--space-24) 0;
    font-size: var(--title-lg);
    font-weight: 600;
  }

  p {
    margin: 0;
    font-size: var(--title-sm);
    line-height: 1.85;
    overflow-wrap: anywhere;
  }
</style>
