<!-- 책을 여는 단추, 마지막으로 읽은 때, 읽던 장. 서재에서 고른 책과 책 정보가 함께 쓴다(docs/DESIGN.md 7.6절). -->
<script lang="ts">
  import { libraryBookChapter } from '../ipc/commands';
  import type { LibraryItem } from '../ipc/types/LibraryItem';
  import { timeText } from '../reading-status';
  import { text } from '../strings/ko';
  import Button from './Button.svelte';

  interface Props {
    /** 책이나 작품. 작품이면 이어 읽을 파일의 것을 보인다. */
    item: LibraryItem;
    title: string;
    /** 보인 뒤 이만큼 지나면 읽던 장을 묻는다(ms). */
    rest?: number;
    kind?: 'primary' | 'normal';
    onopen: (book: number) => void;
    onrelocate: (book: number) => void;
  }

  let { item, title, rest = 0, kind, onopen, onrelocate }: Props = $props();

  const action = $derived(
    item.missing ? 'relocate' : item.last_opened_at === null ? 'read' : 'continue',
  );

  /** 장을 물을 책. 작품이면 이어 읽을 파일이다. 읽은 적이 없으면 묻지 않는다. */
  const reading = $derived(item.last_opened_at === null ? null : item.book);
  let chapter = $state<string | null>(null);
  $effect(() => {
    const book = reading;
    chapter = null;
    if (book === null) return;
    let left = false;
    const timer = setTimeout(async () => {
      // 장 이름은 없어도 되는 정보라 실패해도 알리지 않고 비워 둔다.
      const found = await libraryBookChapter(book).catch(() => null);
      if (!left) chapter = found;
    }, rest);
    return () => {
      left = true;
      clearTimeout(timer);
    };
  });
</script>

<!-- 하는 일이 바뀌어도 같은 단추다. 파일을 다시 찾으면 초점이 그대로 이어 읽기에 있다. -->
<Button
  {kind}
  aria-label={text(`library.${action}.book`, { title })}
  onclick={() => (item.missing ? onrelocate : onopen)(item.book)}
>
  {text(`library.${action}`)}
</Button>
<!-- 늦게 오는 장 이름을 맨 아래에 두어, 와도 위의 단추가 움직이지 않는다. -->
{#if item.last_opened_at !== null}
  <dl>
    <dt>{text('library.details.read_at')}</dt>
    <dd>{timeText(item.last_opened_at)}</dd>
    {#if chapter}
      <dt>{text('library.details.chapter')}</dt>
      <dd class="chapter">{chapter}</dd>
    {/if}
  </dl>
{/if}

<style>
  dl {
    margin: var(--space-20) 0 0;
    padding-top: var(--space-16);
    border-top: 1px solid var(--line);
    font-size: var(--ui-md);
  }

  dt {
    color: var(--muted);
    font-size: var(--ui-sm);
  }

  dd {
    margin: 0 0 var(--space-12);
    overflow-wrap: anywhere;
    word-break: keep-all;
  }

  .chapter {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 4;
    line-clamp: 4;
  }
</style>
