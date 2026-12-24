<!-- 공통 부품을 한 화면에 모은 시험 전용 페이지. 앱에는 들어가지 않는다. 글과 값은 모두 지어냈다. -->
<script lang="ts">
  import Button from '../../../src/lib/components/Button.svelte';
  import Segments from '../../../src/lib/components/Segments.svelte';
  import Slider from '../../../src/lib/components/Slider.svelte';
  import Stepper from '../../../src/lib/components/Stepper.svelte';
  import Switch from '../../../src/lib/components/Switch.svelte';
  import Toolbar from '../../../src/lib/components/Toolbar.svelte';
  import ToolbarButton from '../../../src/lib/components/ToolbarButton.svelte';

  let size = $state(32);
  let align = $state('justify');
  let lineHeight = $state(1.85);
  let measure = $state(38);
  let followOs = $state(false);
  let indent = $state(true);
  let settingsOpen = $state(true);
</script>

<!-- 아이콘은 기준 시안(docs/design/drafts/shared.js)의 것이다. -->
{#snippet svg(path: string)}
  <svg
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.6"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d={path} />
  </svg>
{/snippet}

<Toolbar label="도구 막대">
  <ToolbarButton label="서재" shortcut="library" showLabel>
    {#snippet icon()}{@render svg('M15 5l-7 7 7 7')}{/snippet}
  </ToolbarButton>
  <span class="title">등대지기의 노트 <span class="muted">· 마지막 버스</span></span>
  <ToolbarButton label="목차" shortcut="toc" open={false}>
    {#snippet icon()}{@render svg('M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01')}{/snippet}
  </ToolbarButton>
  <ToolbarButton label="북마크" shortcut="bookmark">
    {#snippet icon()}{@render svg('M7 4h10v16l-5-3.8L7 20z')}{/snippet}
  </ToolbarButton>
  <ToolbarButton
    label="설정"
    shortcut="settings"
    open={settingsOpen}
    onclick={() => (settingsOpen = !settingsOpen)}
  >
    {#snippet icon()}{@render svg('M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4')}{/snippet}
  </ToolbarButton>
</Toolbar>

<main>
  <h1>공통 부품</h1>

  <section class="buttons" aria-label="단추">
    <Button kind="primary">이어 읽기</Button>
    <Button>파일 열기</Button>
    <Button kind="ghost">닫기</Button>
    <Button disabled>폴더 추가</Button>
  </section>

  <section class="panel" aria-label="보기 설정">
    <Stepper
      label="글자 크기"
      less="글자 작게"
      more="글자 크게"
      bind:value={size}
      min={14}
      max={32}
    />
    <Segments
      label="정렬"
      bind:value={align}
      options={[
        { value: 'left', label: '왼쪽' },
        { value: 'justify', label: '양쪽' },
      ]}
    />
    <Slider
      label="줄 간격"
      bind:value={lineHeight}
      min={1.4}
      max={2.4}
      step={0.05}
      display={lineHeight.toFixed(2)}
    />
    <Slider
      label="최대 줄 길이"
      bind:value={measure}
      min={30}
      max={50}
      step={1}
      display={`${measure}자`}
    />
    <Switch label="OS 따르기" bind:checked={followOs} />
    <Switch label="첫 줄 들여쓰기" bind:checked={indent} />
    <Switch label="하드 랩 풀기" checked={false} disabled />
  </section>
</main>

<style>
  .title {
    min-width: 0;
    flex: 1;
    overflow: hidden;
    text-align: center;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .muted {
    color: var(--muted);
  }

  main {
    display: flex;
    flex-direction: column;
    gap: var(--space-24);
    padding: var(--space-32) var(--space-64);
  }

  h1 {
    margin: 0;
    font-family: var(--font-body);
    font-size: var(--title-lg);
    font-weight: 600;
  }

  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-12);
  }

  .panel {
    box-sizing: border-box;
    width: 380px;
    max-width: 100%;
    padding: var(--space-16) var(--space-20);
    border: 1px solid var(--line);
    background: var(--panel);
    box-shadow: var(--shadow);
  }
</style>
