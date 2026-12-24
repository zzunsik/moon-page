import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { applySavedTheme, listenAppEvents, tellFirstPaint, watchUiErrors } from './lib/startup';

const target = document.getElementById('app');
if (!target) {
  throw new Error('#app 요소가 없습니다.');
}

watchUiErrors();
tellFirstPaint();
// 테마를 모른 채 그리면 다른 테마의 색이 잠깐 보인다.
await applySavedTheme();

const app = mount(App, { target });
// 알림의 띠는 App의 알리는 영역이 생긴 뒤에 나와야 화면 읽기 프로그램이 읽는다.
listenAppEvents();

export default app;
