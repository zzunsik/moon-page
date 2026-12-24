<script lang="ts">
  interface Props {
    label: string;
    value: number;
    min: number;
    max: number;
    step: number;
    /** 화면에 보이고 화면 읽기 프로그램이 읽는 값. 예: 38자 */
    display: string;
    /** 끌기를 마쳤을 때. 키보드로는 누를 때마다다. */
    onchange?: () => void;
  }

  let { label, value = $bindable(), min, max, step, display, onchange }: Props = $props();

  const id = $props.id();
  const filled = $derived(((value - min) / (max - min)) * 100);
</script>

<div class="row">
  <label for={id}>{label}</label>
  <input
    {id}
    type="range"
    {min}
    {max}
    {step}
    bind:value
    {onchange}
    aria-valuetext={display}
    style:--filled="{filled}%"
  />
  <span class="value" aria-hidden="true">{display}</span>
</div>

<style>
  .row {
    display: flex;
    min-height: 34px;
    align-items: center;
    gap: var(--space-12);
    font-size: var(--ui-md);
  }

  label {
    width: 5.75rem;
    flex: none;
  }

  .value {
    min-width: 2.5rem;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    text-align: right;
  }

  input {
    min-width: 0;
    height: 24px;
    flex: 1;
    margin: 0;
    appearance: none;
    background: transparent;
    /* 대비 테마가 길의 배경을 지운다. 토큰이 이미 시스템 색이라 그대로 쓴다. */
    forced-color-adjust: none;
  }

  input::-webkit-slider-runnable-track {
    height: 4px;
    border-radius: 2px;
    background: linear-gradient(to right, var(--accent) var(--filled), var(--muted) var(--filled));
  }

  input::-webkit-slider-thumb {
    width: 14px;
    height: 14px;
    box-sizing: border-box;
    margin-top: -5px;
    appearance: none;
    border: 2px solid var(--accent);
    border-radius: 50%;
    background: var(--panel);
  }

  /* 포커스 표시는 손잡이에 그린다(DESIGN.md 8절). */
  input:focus-visible {
    outline: none;
  }

  input:focus-visible::-webkit-slider-thumb {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
</style>
