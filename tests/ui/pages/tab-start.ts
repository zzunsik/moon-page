import {
  endPress,
  focusAside,
  followFocus,
  followPress,
  followTab,
  restoreTabStart,
} from '../../../src/lib/reader/tab-start';

// ?aside  앱처럼 자리를 따라가고, 시험이 창에 aside 이벤트를 보내면 문단에 초점을 잠깐 준다. 적지 않으면
//         브라우저가 하는 대로 둔다
if (new URLSearchParams(location.search).has('aside')) {
  addEventListener('keydown', restoreTabStart, true);
  addEventListener('keydown', followTab);
  addEventListener('focusin', followFocus, true);
  for (const type of ['pointerdown', 'pointerup', 'mousedown'] as const)
    addEventListener(type, followPress, true);
  addEventListener('mouseup', endPress, true);
  addEventListener('aside', () => {
    if (document.activeElement !== document.body) return;
    const paragraph = document.getElementById('held')!;
    for (const element of [paragraph, document.body]) {
      element.tabIndex = -1;
      focusAside(element);
      if (element === paragraph) element.blur();
      element.removeAttribute('tabindex');
    }
  });
}
// 누르면 다른 곳에 초점을 준다.
document.getElementById('end-text')!.onclick = () => document.getElementById('one')!.focus();
document.documentElement.dataset.ready = '';
