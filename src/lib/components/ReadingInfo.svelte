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

  /** 읽던 장. 답을 기다리는 동안에는 `undefined`이고, 알 수 없으면 `null`이다. */
  let chapter = $state<string | null>();
  /** `chapter`를 물은 책. 작품이면 이어 읽을 파일이다. */
  let asked: number | null = null;
  // 목록을 다시 받으면 같은 책이라도 새 `item`이다. 읽다가 돌아오면 위치를 저장한 뒤에 받으므로 다시 묻는다.
  $effect(() => {
    const { book, last_opened_at } = item;
    // 같은 책이면 새 답이 올 때까지 두어 깜박이지 않게 한다.
    if (book !== asked) chapter = undefined;
    asked = book;
    if (last_opened_at === null) return;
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
<!-- 늦게 오는 장 이름은 맨 아래에 두고 자리를 비워 둔다. 와도 위의 단추와 아래의 파일 줄이 움직이지 않는다. -->
{#if item.last_opened_at !== null}
  <dl>
    <dt>{text('library.details.read_at')}</dt>
    <dd>{timeText(item.last_opened_at)}</dd>
    {#if chapter !== null}
      {const waiting = $derived(chapter === undefined)}
      <dt class={{ waiting }}>{text('library.details.chapter')}</dt>
      <dd class={['chapter', { waiting }]}>{chapter ?? '\u00a0'}</dd>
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

  .waiting {
    visibility: hidden;
  }

  .chapter {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 4;
    line-clamp: 4;
  }
</style>
