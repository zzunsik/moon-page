<script lang="ts" generics="Value extends string">
  interface Props {
    label: string;
    value: Value;
    options: readonly { value: Value; label: string }[];
  }

  let { label, value = $bindable(), options }: Props = $props();

  const id = $props.id();
</script>

<div class="row">
  <label for={id}>{label}</label>
  <select {id} bind:value>
    {#each options as option (option.value)}
      <option value={option.value}>{option.label}</option>
    {/each}
  </select>
</div>

<style>
  .row {
    display: flex;
    min-height: 34px;
    align-items: center;
    gap: var(--space-12);
    font-size: var(--ui-md);
  }

  /* 글자를 키워 자리가 모자라면 이름 칸의 빈 곳부터 줄인다. 고른 값이 잘리지 않아야 한다. */
  label {
    min-width: max-content;
    flex: 0 1 5.75rem;
  }

  select {
    min-height: 28px;
    flex: none;
    padding: 0 var(--space-8);
    border: 1px solid var(--muted);
    border-radius: var(--radius-control);
    background: var(--bg);
    color: var(--fg);
    font: inherit;
  }

  select:hover {
    background: var(--hover);
  }
</style>
