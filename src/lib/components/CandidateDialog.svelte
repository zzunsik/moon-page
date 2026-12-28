<!-- 어느 책에서 이어 읽을지 묻는 대화 상자(docs/DESIGN.md 8장, READ-04). -->
<script lang="ts">
  import { onMount } from 'svelte';
  import type { Candidate } from '../ipc/types/Candidate';
  import { showModal } from '../modal';
  import { ago } from '../reader/ago';
  import { percentOf, progressOf } from '../reading-status';
  import { activeTheme } from '../state/theme.svelte';
  import { text } from '../strings/ko';
  import Button from './Button.svelte';

  interface Props {
    /** 최근에 읽은 것부터. */
    candidates: Candidate[];
    /** 처음에 골라 둘 책. `null`은 "새 책"이다. */
    picked: number | null;
    /** `null`은 "새 책"이다. */
    onpick: (book: number | null) => void;
    oncancel: () => void;
  }

  let { candidates, picked: initial, onpick, oncancel }: Props = $props();

  const id = $props.id();
  // 새 책은 -1로 적는다. 라디오 값은 비울 수 없다.
  const NEW = -1;
  // svelte-ignore state_referenced_locally
  let picked = $state(initial ?? NEW);
  let dialog: HTMLDialogElement;

  onMount(() => {
    const gone = showModal(dialog);
    // 줄이 넘치면 브라우저는 스크롤 칸에 초점을 둔다. 바로 화살표로 고르게 고른 줄로 옮긴다.
    dialog.querySelector<HTMLInputElement>('input:checked')?.focus();
    return gone;
  });

  function readSoFar({ byte, size, finished }: Candidate): string | null {
    if (finished) return text('library.status.done');
    if (byte === null || !size) return null;
    return text('reader.percent', {
      percent: percentOf({ progress: progressOf(byte, size, false) }),
    });
  }

  function details(candidate: Candidate): string {
    const { last_opened_at, file_name } = candidate;
    const when = last_opened_at === null ? null : ago(last_opened_at);
    return [readSoFar(candidate), when, file_name].filter((each) => each !== null).join(' · ');
  }

  function onsubmit(event: SubmitEvent) {
    event.preventDefault();
    onpick(picked === NEW ? null : picked);
  }
</script>

{#snippet row(value: number, title: string, note: string)}
  <label class={{ on: picked === value }}>
    <input type="radio" name="{id}-book" {value} bind:group={picked} />
    <span class={['cover', { new: value === NEW }]}></span>
    <span class="name">
      <b>{title}</b>
      <small>{note}</small>
    </span>
  </label>
{/snippet}

<!-- Esc로 닫아도 고르지 않은 것이다. -->
<dialog
  bind:this={dialog}
  onclose={oncancel}
  data-theme={activeTheme.base}
  aria-labelledby="{id}-title"
  aria-describedby="{id}-note"
>
  <form {onsubmit}>
    <h2 id="{id}-title">{text('choose.title')}</h2>
    <p id="{id}-note">{text('choose.note', { count: candidates.length })}</p>
    <div class="rows" role="radiogroup" aria-labelledby="{id}-title">
      {#each candidates as candidate (candidate.book)}
        {@render row(candidate.book, candidate.title, details(candidate))}
      {/each}
      {@render row(NEW, text('choose.new'), text('choose.new.note'))}
    </div>
    <footer>
      <Button onclick={() => dialog.close()}>{text('choose.cancel')}</Button>
      <Button kind="primary" type="submit">{text('choose.confirm')}</Button>
    </footer>
  </form>
</dialog>

<style>
  dialog {
    box-sizing: border-box;
    width: 560px;
    max-width: calc(100vw - 2 * var(--space-24));
    max-height: calc(100vh - 2 * var(--space-24));
    padding: 0;
    border: 1px solid var(--line);
    border-radius: var(--radius-dialog);
    background: var(--panel);
    box-shadow: var(--shadow);
    color: var(--fg);
    word-break: keep-all;
  }

  dialog::backdrop {
    background: var(--scrim);
  }

  /* 글자를 키우거나 후보가 많아도 단추는 보이고 줄만 스크롤한다. */
  form {
    display: flex;
    box-sizing: border-box;
    max-height: calc(100vh - 2 * var(--space-24) - 2px);
    flex-direction: column;
    padding: var(--space-24);
  }

  h2 {
    margin: 0;
    font-size: var(--ui-2xl);
    font-weight: 600;
  }

  p {
    margin: var(--space-8) 0 var(--space-12);
    color: var(--muted);
    font-size: var(--ui-lg);
  }

  /* 스크롤 칸이 고른 줄의 링과 포커스 표시를 자르지 않게 둘레를 넓힌다. */
  .rows {
    display: grid;
    overflow-y: auto;
    min-height: 0;
    gap: var(--space-8);
    margin: 0 -6px;
    padding: 6px;
  }

  label {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 12px 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius-tile);
  }

  .on {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }

  label:has(:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 3px;
  }

  input {
    flex: none;
    margin: 0;
    accent-color: var(--accent);
    outline: none;
  }

  .cover {
    width: 40px;
    height: 56px;
    box-sizing: border-box;
    flex: none;
    border: 1px solid var(--line);
    border-radius: var(--radius-cover);
    background: var(--ui);
  }

  .new {
    border-style: dashed;
    background: none;
  }

  .name {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  b {
    display: block;
    font-family: var(--font-body);
    font-size: var(--ui-xl);
    font-weight: 600;
  }

  small {
    color: var(--muted);
    font-size: var(--ui-sm);
  }

  footer {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-8);
    margin-top: var(--space-16);
  }
</style>
