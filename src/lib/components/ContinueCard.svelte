<!-- 이어 읽기 카드(docs/DESIGN.md 7.6절). -->
<script lang="ts">
  import type { ContinueCard } from '../ipc/types/ContinueCard';
  import { percentOf, timeText } from '../reading-status';
  import { activeTheme } from '../state/theme.svelte';
  import { text } from '../strings/ko';
  import { entryTitle } from '../work-entries';
  import Button from './Button.svelte';
  import Cover from './Cover.svelte';

  interface Props {
    card: ContinueCard;
    /** 이어 읽기 단추의 id. 서재를 열면 초점을 준다. */
    buttonId: string;
    onopen: (book: number) => void;
    onrelocate: (book: number) => void;
  }

  let { card, buttonId, onopen, onrelocate }: Props = $props();

  const id = $props.id();
  const item = $derived(card.item);
  const work = $derived(item.work);
  const title = $derived(entryTitle(item));
  const percent = $derived(percentOf(work ?? item));
  /** 작품이면 몇 번째 파일을 읽던 중인지도 적는다. */
  const file = $derived(
    work && text('work.place', { position: work.position, count: work.volumes.length }),
  );
  const place = $derived([item.author, file, card.chapter].filter(Boolean).join(' · '));
  const read = $derived.by(() => {
    if (item.last_opened_at === null) return '';
    const when = text('library.read_at', { when: timeText(item.last_opened_at) });
    if (percent === 100) return text('library.status.done_at', { when });
    return percent === null ? when : text('library.status.reading', { percent, when });
  });
</script>

<!-- 바탕이 --panel이라 글자도 정해진 테마의 색을 쓴다. 사용자 색의 글자는 안 보일 수 있다. -->
<section data-theme={activeTheme.base} aria-labelledby="{id}-label {id}-title">
  <Cover book={work?.work ?? item.book} {title} author={item.author} size="card" />
  <div class="info">
    <p class="label" id="{id}-label">{text('library.continue')}</p>
    <h2 id="{id}-title">{title}</h2>
    {#if place}<p class="place">{place}</p>{/if}
    {#if percent !== null}
      <div class="bar"><i style:width="{percent}%"></i></div>
    {/if}
    <p>{read}</p>
    {#if item.missing}<p class="missing">{text('library.status.missing')}</p>{/if}
  </div>
  <div class="action">
    {#if item.missing}
      <Button id={buttonId} kind="primary" onclick={() => onrelocate(item.book)}>
        {text('library.relocate')}
      </Button>
    {:else}
      <Button
        id={buttonId}
        kind="primary"
        aria-describedby="{id}-title"
        onclick={() => onopen(item.book)}
      >
        {text('library.continue')}
      </Button>
      <kbd>{text('library.continue.key')}</kbd>
    {/if}
  </div>
</section>

<style>
  section {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-16) var(--space-24);
    padding: var(--space-20) var(--space-24);
    border: 1px solid var(--line);
    border-radius: var(--radius-card);
    background: var(--panel);
    color: var(--fg);
  }

  .info {
    min-width: 0;
    flex: 1 1 14rem;
  }

  p {
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-md);
    overflow-wrap: anywhere;
  }

  .label {
    color: var(--accent);
    font-size: var(--ui-sm);
    font-weight: 600;
  }

  h2 {
    display: -webkit-box;
    margin: var(--space-4) 0;
    overflow: hidden;
    -webkit-box-orient: vertical;
    font-family: var(--font-body);
    font-size: var(--title-md-card);
    font-weight: 600;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    line-height: 1.35;
    overflow-wrap: anywhere;
    word-break: keep-all;
  }

  /* 작가는 500자까지 쓸 수 있다. 카드가 창보다 길어지지 않게 한다. */
  .place {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  .bar {
    height: 3px;
    max-width: 520px;
    margin: var(--space-12) 0 var(--space-8);
    border-radius: 2px;
    background: var(--line);
  }

  .bar i {
    display: block;
    height: 100%;
    border-radius: 2px;
    background: var(--accent);
  }

  .missing {
    color: var(--accent);
  }

  .action {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-8);
  }

  kbd {
    padding: 0 var(--space-8);
    border: 1px solid var(--line);
    border-radius: var(--radius-control);
    color: var(--muted);
    font-family: var(--font-ui);
    font-size: var(--ui-xs);
  }

  @media (forced-colors: active) {
    .bar i {
      forced-color-adjust: none;
    }
  }
</style>
