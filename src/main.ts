import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { listenAppEvents, showInTheme, watchUiErrors } from './lib/startup';

const target = document.getElementById('app');
if (!target) {
  throw new Error('#app 요소가 없습니다.');
}

watchUiErrors();
listenAppEvents();
void showInTheme();

export default mount(App, { target });
