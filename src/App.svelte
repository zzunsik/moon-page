<script lang="ts">
  import { getAppVersion } from './lib/app-version';

  const version = getAppVersion();
</script>

<main>
  <h1>Moon Page</h1>
  <p>읽을 TXT 소설을 여는 기능은 곧 추가됩니다.</p>
  <p class="version" aria-live="polite">
    {#await version}
      버전 확인 중
    {:then value}
      버전 {value}
    {:catch}
      버전을 불러오지 못했습니다.
    {/await}
  </p>
</main>

<style>
  main {
    display: flex;
    box-sizing: border-box;
    min-height: 100vh;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    padding: 2rem;
    text-align: center;
  }

  h1 {
    margin: 0;
    font-size: 2rem;
  }

  p {
    margin: 0;
  }

  .version {
    color: var(--muted);
    font-size: 0.875rem;
  }
</style>
