import { mount } from 'svelte';
import '../../../src/app.css';
import { setTheme } from '../../../src/lib/theme/theme';
import Components from './Components.svelte';
import { themeFromUrl } from './theme-param';

setTheme(themeFromUrl());
mount(Components, { target: document.getElementById('app')! });
