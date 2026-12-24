<script lang="ts">
  interface Props {
    label: string;
    checked: boolean;
    disabled?: boolean;
  }

  let { label, checked = $bindable(), disabled = false }: Props = $props();
</script>

<label class={{ disabled }}>
  <span>{label}</span>
  <input type="checkbox" role="switch" bind:checked {disabled} />
</label>

<style>
  label {
    display: flex;
    min-height: 34px;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-12);
    font-size: var(--ui-md);
  }

  .disabled {
    opacity: 0.45;
  }

  /* 길은 20px이고 누르는 영역은 24px이다(NF-A11Y-10). */
  input {
    position: relative;
    width: 34px;
    height: 24px;
    flex: none;
    margin: 0;
    appearance: none;
    border-radius: 12px;
  }

  input::before,
  input::after {
    position: absolute;
    box-sizing: border-box;
    content: '';
  }

  input::before {
    inset: 2px 0;
    border: 1px solid var(--muted);
    border-radius: 10px;
    background: var(--panel);
  }

  input::after {
    top: 5px;
    left: 3px;
    width: 14px;
    height: 14px;
    border: 7px solid var(--muted);
    border-radius: 50%;
  }

  input:checked::before {
    border-color: var(--accent);
    background: var(--accent);
  }

  input:checked::after {
    left: 17px;
    border-color: var(--accent-fg);
  }
</style>
