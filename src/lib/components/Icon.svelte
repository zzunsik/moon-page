<script lang="ts" module>
  // 기준 시안(docs/design/drafts/shared.js)의 아이콘.
  const paths = {
    back: 'M15 5l-7 7 7 7',
    toc: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
    return: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
    settings:
      'M4 7h9M17 7h3M4 17h3M11 17h9M13 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0M7 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
    full: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
    search: 'M4.5 11a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0-13 0M20 20l-4.4-4.4',
    bookmark: 'M7 4h10v16l-5-3.8L7 20z',
    plus: 'M12 5v14M5 12h14',
    close: 'M6 6l12 12M18 6L6 18',
    more: 'M5 12a.8.8 0 1 0 1.6 0a.8.8 0 1 0-1.6 0M11.2 12a.8.8 0 1 0 1.6 0a.8.8 0 1 0-1.6 0M17.4 12a.8.8 0 1 0 1.6 0a.8.8 0 1 0-1.6 0',
    moon: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z',
    alert: 'M12 4l9 16H3zM12 10v4.5M12 17.5v.01',
    layers: 'M12 4l9 5-9 5-9-5zM3 14l9 5 9-5',
    group: 'M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z',
    panel: 'M4 5h16v14H4zM14.5 5v14',
    grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
    check: 'M5 12.5l4.5 4.5L19 7.5',
    up: 'M6 15l6-6 6 6',
    down: 'M6 9l6 6 6-6',
    copy: 'M10 8h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zM16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3',
  };
</script>

<script lang="ts">
  interface Props {
    name: keyof typeof paths;
    size?: number;
  }

  let { name, size = 16 }: Props = $props();
</script>

<!-- 뜻은 옆의 글자가 전한다. 화면 읽기 프로그램에는 숨긴다. -->
<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.6"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  <path d={paths[name]} />
</svg>

<style>
  svg {
    flex: none;
  }
</style>
