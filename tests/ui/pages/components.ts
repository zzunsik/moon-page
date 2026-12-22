import { mount } from 'svelte';
import '../../../src/app.css';
import { setTheme } from '../../../src/lib/theme/theme';
import Components from './Components.svelte';
import { setThemeFromUrl } from './theme-param';

setTheme('system');
setThemeFromUrl();
mount(Components, { target: document.getElementById('app')! });
