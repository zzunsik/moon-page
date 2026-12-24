<!-- 이름, 글자 칸, 칸 아래의 오류(docs/DESIGN.md 8장). 책 정보와 검색이 쓴다. -->
<script lang="ts">
  import { keepComposing } from '../ime';
  import Icon from './Icon.svelte';

  interface Props {
    label: string;
    /** 이름을 화면 읽기 프로그램에만 알린다. */
    hideLabel?: boolean;
    value: string;
    /** 칸 아래에 보일 오류. */
    error: string | null;
    oninput?: () => void;
  }

  let { label, hideLabel = false, value = $bindable(), error, oninput }: Props = $props();

  const id = $props.id();
  let input: HTMLInputElement;

  export function focus(): void {
    input.focus();
  }

  export function select(): void {
    input.select();
  }
</script>

<!-- maxlength를 두지 않는다. 붙여 넣은 글을 알리지 않고 자르고, 이모지를 두 글자로 센다. -->
<div>
  <label for={id} class={{ hidden: hideLabel }}>{label}</label>
  <input
    bind:this={input}
    bind:value
    {id}
    type="text"
    autocomplete="off"
    aria-invalid={error === null ? undefined : 'true'}
    aria-describedby={error === null ? undefined : `${id}-error`}
    onkeydown={keepComposing}
    {oninput}
  />
  {#if error !== null}<p id="{id}-error"><Icon name="alert" /><span>{error}</span></p>{/if}
</div>

<style>
  div {
    position: relative;
    display: grid;
    min-width: 0;
    gap: var(--space-4);
  }

  label {
    font-size: var(--ui-md);
  }

  .hidden {
    position: absolute;
    overflow: hidden;
    width: 1px;
    height: 1px;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  input {
    box-sizing: border-box;
    width: 100%;
    min-height: 34px;
    padding: var(--space-4) var(--space-8);
    border: 1px solid var(--muted);
    border-radius: var(--radius-control);
    background: var(--bg);
    color: var(--fg);
    font: inherit;
    font-size: var(--ui-lg);
  }

  p {
    display: flex;
    align-items: center;
    gap: var(--space-4);
    margin: 0;
    color: var(--accent);
    font-size: var(--ui-sm);
    word-break: keep-all;
  }
</style>
