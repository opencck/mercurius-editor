import { createApp } from 'vue';
import '../src/editor.css';
import './demo.css';
import Demo from './Demo.vue';

createApp(Demo).mount('#app');

// ?zoom=1.4 — a pane of the application may have its own zoom
const zoom = new URLSearchParams(location.search).get('zoom');
if (zoom !== null) {
  document.querySelector('main')?.style.setProperty('zoom', zoom);
}
