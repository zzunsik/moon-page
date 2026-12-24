<!-- 업데이트 확인을 할지 묻는 띠와 새 버전 알림 띠(APP-02). -->
<script lang="ts">
  import { updates } from '../state/updates.svelte';
  import { text } from '../strings/ko';
  import Band from './Band.svelte';
  import Button from './Button.svelte';
</script>

{#if updates.asking}
  <Band>
    <p>{text('update.ask.title')}</p>
    <p>{text('update.ask.note')}</p>
    {#snippet buttons()}
      <Button kind="primary" onclick={() => updates.answer(true)}>{text('update.ask.yes')}</Button>
      <Button onclick={() => updates.answer(false)}>{text('update.ask.no')}</Button>
    {/snippet}
  </Band>
{/if}
{#if updates.available}
  <Band>
    <p>{text('update.available', { version: updates.available })}</p>
    {#snippet buttons()}
      <Button onclick={updates.openReleases}>{text('update.open')}</Button>
      <Button kind="ghost" onclick={updates.dismiss}>{text('action.close')}</Button>
    {/snippet}
  </Band>
{/if}
