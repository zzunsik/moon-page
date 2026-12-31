<!-- 동작 하나의 키를 바꾸고 더하고 빼는 창(docs/DESIGN.md 8장, KEY-04). 받을 수 있는 키를 누르면 바로 저장한다. -->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import {
    changeBy,
    keysOf,
    MAX_KEYS,
    redo,
    refusalOf,
    type Change,
    type Edit,
  } from '../keys/change-keys';
  import { comboOf, essential, type Action } from '../keys/key-map';
  import { showModal } from '../modal';
  import { alerts } from '../state/alerts.svelte';
  import { keys } from '../state/keys.svelte';
  import { actionName, keyAsMeans, keyAsObject, keyAsTopic, text } from '../strings/ko';
  import Button from './Button.svelte';
  import Icon from './Icon.svelte';
  import KeyCaps from './KeyCaps.svelte';

  let { action, onclose }: { action: Action; onclose: () => void } = $props();

  const id = $props.id();
  const combos = $derived(keysOf(keys.current, action));

  /** 새 키를 기다리는 자리. `replaces`가 `null`이면 키를 더하는 것이다. */
  let waiting = $state.raw<{ replaces: string | null } | null>(null);
  /** 다른 동작의 키를 옮길지 묻는 중이면 옮길 때 할 일과 옮길 키, 알릴 말. */
  let asking = $state.raw<{ edit: Edit; taken: Change['taken']; done: string } | null>(null);
  let notice = $state.raw<{ message: string; warns: boolean } | null>(null);
  /** 키를 기다리거나 묻기 시작한 단추. 끝나면 초점이 여기에 있다. */
  let from: HTMLElement | null = null;
  /** 지금까지 말을 바꾼 횟수. */
  let said = 0;
  let dialog: HTMLDialogElement;
  let area: HTMLElement;

  onMount(() => showModal(dialog));

  // 저장하지 못한 키의 줄은 사라진다. 거기에 초점이 있었으면 오류 창이 닫힐 때 브라우저가 돌려줄 곳이 없다(#272).
  $effect(() => {
    void alerts.dialogs;
    if (document.activeElement === document.body) focusLeft();
  });

  /** 초점을 남은 단추로 옮긴다. */
  function focusLeft() {
    const left = dialog.querySelectorAll<HTMLElement>('li [data-change]');
    (left[left.length - 1] ?? dialog.querySelector<HTMLElement>('[data-add]'))?.focus();
  }

  /** 할 말을 바꾼다. 창이 작아 가려져 있으면 보이게 옮긴다. */
  function say(message: string | null, warns = false) {
    said += 1;
    notice = message === null ? null : { message, warns };
    if (notice) void tick().then(() => area?.scrollIntoView({ block: 'nearest' }));
  }
  const warn = (message: string) => say(message, true);

  function stop(message: string | null = null) {
    waiting = null;
    say(message);
  }

  /** 두 번 누른 마우스의 둘째는 듣지 않는다. 막 시작한 것을 그만두거나 다음 키까지 빼게 된다. */
  const isSecondClick = ({ detail }: MouseEvent) => detail > 1;

  function wait(event: MouseEvent, replaces: string | null) {
    if (isSecondClick(event)) return;
    if (waiting?.replaces === replaces) return stop(text('change_keys.result.same'));
    asking = null;
    if (replaces === null && combos.length >= MAX_KEYS) {
      return warn(text('change_keys.refused.full', { count: MAX_KEYS }));
    }
    from = event.currentTarget as HTMLElement;
    from.focus();
    waiting = { replaces };
    say(text('change_keys.waiting.note'));
  }

  function onkeydown(event: KeyboardEvent) {
    const alone = !event.ctrlKey && !event.altKey && !event.metaKey;
    if (asking && event.key === 'Escape' && !event.isComposing) {
      // 묻는 것만 그만두고 창은 그대로 둔다.
      event.preventDefault();
      event.stopPropagation();
      return dismiss();
    }
    if (!waiting) return;
    // 다음 단추로 간다. 갇히지 않는다.
    if (event.key === 'Tab' && alone) return stop();
    // 누른 키가 앱의 단축키로 듣거나 창을 닫지 않게 먼저 막는다.
    event.stopPropagation();
    // 입력기가 먼저 받은 키는 무엇인지 알 수 없다.
    if (event.isComposing || event.key === 'Process') return;
    event.preventDefault();
    if (event.repeat || ['Control', 'Shift', 'Alt', 'AltGraph', 'Meta'].includes(event.key)) return;
    if (event.key === 'Escape' && alone && !event.shiftKey) {
      return stop(text('change_keys.result.same'));
    }
    take(event, waiting.replaces);
  }

  function take(event: KeyboardEvent, replaces: string | null) {
    const refusal = refusalOf(event, action);
    if (refusal !== null) return warn(text(`change_keys.refused.${refusal}`));
    const combo = comboOf(event)!;
    if (combo === replaces) return stop(text('change_keys.result.same'));
    if (keys.current.ownerOf(combo) === action) return warn(text('change_keys.refused.already'));

    const replacing = replaces !== null && combos.includes(replaces);
    const done = replacing
      ? text('change_keys.result.changed', { key: keyAsMeans(combo) })
      : text('change_keys.result.added', { key: keyAsObject(combo) });
    apply(replacing ? { remove: replaces, add: combo } : { add: combo }, done);
  }

  /** 겹치는 키가 없으면 저장하고, 있으면 묻거나 거절한다. */
  function apply(edit: Edit, done: string) {
    const { taken, stuck } = changeBy(keys.current, action, edit);
    if (stuck) {
      const key = keyAsTopic(stuck.combo);
      return warn(text('change_keys.refused.stuck', { key, action: actionName(stuck.owner) }));
    }
    waiting = null;
    if (taken.length === 0) return void save(edit, taken, done);
    asking = { edit, taken, done };
    const used = taken.map(({ combo, owner }) =>
      text('change_keys.taken', { key: keyAsTopic(combo), action: actionName(owner) }),
    );
    warn([...used, text('change_keys.taken.ask')].join(' '));
    void tick().then(() => area.querySelector('button')?.focus());
  }

  /** 묻던 단추가 사라지기 전에 초점을 돌려놓는다. */
  function dismiss() {
    if (from?.isConnected) from.focus();
    else focusLeft();
    asking = null;
    say(null);
  }

  function move() {
    if (!asking) return;
    const { edit, taken, done } = asking;
    dismiss();
    void save(edit, taken, done);
  }

  /** 저장이 끝난 뒤에 알린다. 그사이 다른 일을 시작했으면 그 말을 덮지 않는다. 실패는 오류 대화 상자가 알린다. */
  async function save(edit: Edit, taken: Change['taken'], done: string) {
    say(null);
    const mine = said;
    // 차례가 오기 전에 창이 닫힐 수 있으므로 지금 것을 쓴다.
    const target = action;
    const saved = await keys.change((map) => redo(map, target, edit, taken));
    if (saved && mine === said) say(done);
  }

  async function remove(event: MouseEvent, combo: string, index: number) {
    if (isSecondClick(event)) return;
    asking = null;
    if (combos.length === 1 && essential.includes(action)) {
      return warn(text('change_keys.refused.last'));
    }
    const done = text('change_keys.result.removed', { key: keyAsObject(combo) });
    void save({ remove: combo }, [], done);
    await tick();
    // 뺀 줄의 단추에 있던 초점은 갈 곳을 잃는다.
    const buttons = dialog.querySelectorAll<HTMLElement>('[data-remove]');
    (buttons[Math.min(index, buttons.length - 1)] ?? dialog.querySelector('[data-add]')).focus();
  }

  function reset(event: MouseEvent) {
    if (isSecondClick(event)) return;
    from = event.currentTarget as HTMLElement;
    asking = null;
    apply('default', text('change_keys.result.reset'));
  }
</script>

{#snippet slot()}<span class="slot">{text('change_keys.waiting')}</span>{/snippet}

<!-- 키는 창의 어디에서 눌러도 먼저 받는다. -->
<dialog
  bind:this={dialog}
  {onclose}
  onkeydowncapture={onkeydown}
  onfocusout={({ target }) => {
    if (waiting && target === from) stop();
  }}
  aria-labelledby="{id}-title"
>
  <h2 id="{id}-title">{text('change_keys.of', { action: actionName(action) })}</h2>
  <!-- 바꾼 키의 단추가 초점을 잃지 않게 차례로 잇는다. -->
  <ul>
    {#each combos as combo, i (i)}
      {const taking = $derived(waiting?.replaces === combo)}
      <li>
        {#if taking}{@render slot()}{:else}<KeyCaps {combo} />{/if}
        <Button
          data-change
          aria-label={taking ? undefined : text('change_keys.change.key', { key: combo })}
          onclick={(event: MouseEvent) => wait(event, combo)}
        >
          {text(taking ? 'change_keys.stop' : 'change_keys.change')}
        </Button>
        <Button
          data-remove
          aria-label={text('change_keys.remove.key', { key: combo })}
          onclick={(event: MouseEvent) => void remove(event, combo, i)}
        >
          {text('change_keys.remove')}
        </Button>
      </li>
    {:else}
      {#if waiting === null}<li class="none">{text('keys.none')}</li>{/if}
    {/each}
    {#if waiting?.replaces === null}<li>{@render slot()}</li>{/if}
  </ul>
  <Button data-add onclick={(event: MouseEvent) => wait(event, null)}>
    {text(waiting?.replaces === null ? 'change_keys.stop' : 'change_keys.add')}
  </Button>
  <div class="area" bind:this={area}>
    <div role="status">
      <!-- 같은 까닭으로 다시 거절해도 읽히게 새로 그린다. -->
      {#key notice}
        {#if notice}
          <p id="{id}-notice">
            {#if notice.warns}<span class="icon"><Icon name="alert" /></span>{/if}{notice.message}
          </p>
        {/if}
      {/key}
    </div>
    {#if asking}
      <div class="answers">
        <Button kind="primary" aria-describedby="{id}-notice" onclick={move}>
          {text('change_keys.move')}
        </Button>
        <Button kind="ghost" onclick={dismiss}>{text('change_keys.stop')}</Button>
      </div>
    {/if}
  </div>
  <footer>
    <Button onclick={reset}>{text('change_keys.reset')}</Button>
    <Button onclick={() => dialog.close()}>{text('action.close')}</Button>
  </footer>
</dialog>

<style>
  dialog {
    box-sizing: border-box;
    width: 460px;
    max-width: calc(100vw - 2 * var(--space-24));
    max-height: calc(100vh - 2 * var(--space-24));
    padding: var(--space-24);
    border: 1px solid var(--line);
    border-radius: var(--radius-dialog);
    background: var(--panel);
    box-shadow: var(--shadow);
    color: var(--fg);
    word-break: keep-all;
  }

  dialog::backdrop {
    background: var(--scrim);
  }

  h2 {
    margin: 0;
    font-size: var(--ui-2xl);
    font-weight: 600;
  }

  ul {
    margin: var(--space-16) 0 var(--space-8);
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    padding: var(--space-4) 0;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-4) var(--space-8);
    font-size: var(--ui-md);
  }

  /* 단추는 오른쪽에 모은다. */
  li > :global(:first-child) {
    margin-right: auto;
  }

  .none {
    color: var(--muted);
  }

  /* 키를 받는 자리. 색을 몰라도 점선과 글로 알아본다. */
  .slot {
    padding: var(--space-4) var(--space-8);
    border: 2px dashed var(--accent);
    border-radius: var(--radius-control);
  }

  /* 말이 나왔다 사라져도 아래의 단추가 크게 움직이지 않게 두 줄만큼 비워 둔다. */
  .area {
    min-height: calc(3 * var(--ui-md));
    margin-top: var(--space-12);
    font-size: var(--ui-md);
  }

  p {
    display: flex;
    margin: 0;
    gap: var(--space-8);
  }

  .icon {
    display: flex;
    height: calc(1.5 * var(--ui-md));
    align-items: center;
    color: var(--accent);
  }

  .answers {
    display: flex;
    flex-wrap: wrap;
    margin-top: var(--space-8);
    gap: var(--space-8);
  }

  footer {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-8);
    margin-top: var(--space-16);
  }
</style>
