<!-- 인코딩을 고르는 대화 상자. 후보마다 첫 몇 줄을 보인다(docs/formats.md 4.7절, OPEN-07). -->
<script lang="ts">
  import { onMount } from 'svelte';
  import type { EncodingPreview } from '../ipc/types/EncodingPreview';
  import { isHeldPress, isSecondClick } from '../reader/press';
  import { activeTheme } from '../state/theme.svelte';
  import { encodingName, text } from '../strings/ko';
  import Button from './Button.svelte';

  interface Props {
    previews: readonly EncodingPreview[];
    /** 지금 쓰는 인코딩. */
    current: string;
    /** 고르지 않고 닫았으면 `null`이다. */
    onclose: (encoding: string | null) => void;
  }

  let { previews, current, onclose }: Props = $props();

  const id = $props.id();
  let picked = $state(current);
  let chosen: string | null = null;
  let dialog: HTMLDialogElement;

  onMount(() => {
    dialog.showModal();
    // 줄이 넘치면 브라우저는 스크롤 칸에 초점을 둔다. 바로 화살표로 고르게 고른 줄로 옮긴다.
    dialog.querySelector<HTMLInputElement>('input:checked')?.focus();
  });

  function onsubmit(event: SubmitEvent) {
    event.preventDefault();
    chosen = picked;
    // 화면에서 빼기 전에 닫아야 연 단추로 초점이 돌아간다.
    dialog.close();
  }

  // 대화 상자를 연 키를 아직 누르고 있거나 두 번 눌러 열었을 때 보지도 않고 고르지 않게 한다.
  function onkeydown(event: KeyboardEvent) {
    if (isHeldPress(event)) event.preventDefault();
  }

  function onclick(event: MouseEvent) {
    if (isSecondClick(event)) event.preventDefault();
  }
</script>

<!-- 안의 라디오와 단추에서 올라온 키다. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<dialog
  bind:this={dialog}
  onclose={() => onclose(chosen)}
  {onkeydown}
  data-theme={activeTheme.base}
  aria-labelledby="{id}-title"
  aria-describedby="{id}-note"
>
  <form {onsubmit}>
    <h2 id="{id}-title">{text('encoding.title')}</h2>
    <p class="note" id="{id}-note">{text('encoding.note')}</p>
    <div class="rows" role="radiogroup" aria-labelledby="{id}-title">
      {#each previews as { encoding, lines }, i (encoding)}
        <label class:on={picked === encoding}>
          <input
            type="radio"
            name="{id}-encoding"
            value={encoding}
            bind:group={picked}
            aria-labelledby="{id}-name-{i}"
            aria-describedby="{id}-lines-{i}"
          />
          <span class="choice">
            <b id="{id}-name-{i}">
              {encodingName(encoding)}{#if encoding === current}<small>
                  {text('encoding.current')}
                </small>{/if}
            </b>
            <span class="lines" id="{id}-lines-{i}">
              {#each lines as line, n (n)}<span>{line}</span>{:else}<span>
                  {text('encoding.empty')}
                </span>{/each}
            </span>
          </span>
        </label>
      {/each}
    </div>
    <footer>
      <Button onclick={() => dialog.close()}>{text('action.cancel')}</Button>
      <Button kind="primary" type="submit" {onclick}>{text('encoding.confirm')}</Button>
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

  /* 글자를 키워도 단추는 보이고 줄만 스크롤한다. */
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

  .note {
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
    min-width: 0;
    align-items: flex-start;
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
    margin: 4px 0 0;
    accent-color: var(--accent);
    outline: none;
  }

  .choice {
    min-width: 0;
    flex: 1;
  }

  b {
    display: block;
    font-size: var(--ui-md);
    font-weight: 600;
  }

  small {
    color: var(--muted);
    font-size: var(--ui-sm);
    font-weight: 400;
  }

  .lines {
    display: block;
    margin-top: var(--space-4);
    font-family: var(--font-body);
    font-size: var(--ui-lg);
  }

  .lines span {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  footer {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-8);
    margin-top: var(--space-16);
  }
</style>
