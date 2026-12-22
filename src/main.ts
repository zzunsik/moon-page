import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { listenAppEvents, watchUiErrors } from './lib/startup';
import { setTheme } from './lib/theme/theme';

const target = document.getElementById('app');
if (!target) {
  throw new Error('#app 요소가 없습니다.');
}

// 고른 테마를 저장하는 기능(#26, #34)이 생기기 전까지는 OS를 따른다.
setTheme('system');

watchUiErrors();
listenAppEvents();

export default mount(App, { target });
