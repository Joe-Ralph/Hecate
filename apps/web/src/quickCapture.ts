/**
 * Quick-capture window (desktop only). Hands the typed text to the Rust shell,
 * which forwards it to the main window to be added to today's daily note.
 */

import { invoke } from '@tauri-apps/api/core';

const form = document.getElementById('capture-form') as HTMLFormElement;
const input = document.getElementById('capture-input') as HTMLInputElement;

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = input.value;
  input.value = '';
  await invoke('quick_capture_submit', { text });
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    input.value = '';
    invoke('quick_capture_close');
  }
});

// The window is hidden and re-shown, not recreated, so refocus every time.
window.addEventListener('focus', () => input.focus());
