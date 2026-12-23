<!-- 분할 단추(docs/DESIGN.md 8장). -->
<script lang="ts" generics="Value extends string">
  interface Props {
    label: string;
    value: Value;
    options: readonly { value: Value; label: string }[];
  }

  let { label, value = $bindable(), options }: Props = $props();

  const id = $props.id();
</script>

<div class="row" role="radiogroup" aria-labelledby={id}>
  <span class="name" {id}>{label}</span>
  <div class="segments">
    {#each options as option (option.value)}
      <label>
        <input type="radio" name="{id}-segment" value={option.value} bind:group={value} />
        {option.label}
      </label>
    {/each}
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

  .segments {
    display: flex;
    border: 1px solid var(--muted);
    border-radius: var(--radius-control);
  }

  label {
    position: relative;
    display: flex;
    min-height: 26px;
    align-items: center;
    padding: 0 var(--space-12);
    font-size: var(--ui-sm);
    white-space: nowrap;
    /* 대비 테마가 고른 칸의 바탕을 지운다. 토큰이 이미 시스템 색이라 그대로 쓴다. */
    forced-color-adjust: none;
  }

  label + label {
    border-left: 1px solid var(--muted);
  }

  label:first-child {
    border-radius: 5px 0 0 5px;
  }

  label:last-child {
    border-radius: 0 5px 5px 0;
  }

  label:hover {
    background: var(--hover);
  }

  label:has(:checked) {
    background: var(--accent);
    color: var(--accent-fg);
  }

  label:has(:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
  }
</style>
