import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { listenAppEvents, watchUiErrors } from './lib/startup';
import { settings } from './lib/state/settings.svelte';
import { setTheme, systemTheme } from './lib/theme/theme';

const target = document.getElementById('app');
if (!target) {
  throw new Error('#app 요소가 없습니다.');
}

// 저장된 설정을 읽을 때까지 OS를 따른다. 읽으면 App.svelte가 고른 테마로 바꾼다.
setTheme(systemTheme);

watchUiErrors();
listenAppEvents();
void settings.load();

export default mount(App, { target });
