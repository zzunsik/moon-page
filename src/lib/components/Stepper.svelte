<!-- 단계 단추 − 19 +(docs/DESIGN.md 8장). -->
<script lang="ts">
  interface Props {
    label: string;
    /** 줄이는 단추와 늘리는 단추의 이름. */
    less: string;
    more: string;
    value: number;
    min: number;
    max: number;
  }

  let { label, less, more, value = $bindable(), min, max }: Props = $props();

  const id = $props.id();
</script>

<!-- 끝 값에서 disabled로 끄면 누르던 단추가 초점을 잃는다. -->
{#snippet step(name: string, sign: string, to: number)}
  {const off = $derived(to < min || to > max)}
  <button
    type="button"
    aria-label={name}
    aria-disabled={off}
    data-repeats
    onclick={() => !off && (value = to)}
  >
    {sign}
  </button>
{/snippet}

<div class="row" role="group" aria-labelledby={id}>
  <span class="name" {id}>{label}</span>
  <div class="steps">
    {@render step(less, '−', value - 1)}
    <output>{value}</output>
    {@render step(more, '+', value + 1)}
  </div>
</div>

<style>
  .row {
    display: flex;
    min-height: 34px;
    align-items: center;
    gap: var(--space-12);
    font-size: var(--ui-md);
  }

  /* 글자를 키워 자리가 모자라면 이름 칸의 빈 곳부터 줄인다. */
  .name {
    min-width: max-content;
    flex: 0 1 5.75rem;
  }

  .steps {
    display: flex;
    border: 1px solid var(--muted);
    border-radius: var(--radius-control);
  }

  button {
    min-width: 30px;
    min-height: 26px;
    padding: 0;
    border: 0;
    border-radius: 5px;
    background: transparent;
    color: var(--fg);
    font: inherit;
  }

  button:hover {
    background: var(--hover);
  }

  button[aria-disabled='true'] {
    background: transparent;
    opacity: 0.45;
  }

  /* 끝 값에서도 초점은 받는다. 초점 표시는 흐려지지 않게 글자만 흐리게 한다(NF-A11Y-04). */
  button[aria-disabled='true']:focus-visible {
    color: color-mix(in srgb, var(--fg) 45%, transparent);
    opacity: 1;
  }

  /* 대비 테마가 위의 색을 보통 글자색으로 바꾼다. */
  @media (forced-colors: active) {
    button[aria-disabled='true']:focus-visible {
      color: GrayText;
    }
  }

  output {
    display: grid;
    min-width: 44px;
    border: solid var(--muted);
    border-width: 0 1px;
    font-variant-numeric: tabular-nums;
    place-items: center;
  }
</style>
