import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './index.css';
import { isDesktop } from './platform/desktop';

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// PWA: offline app shell in production builds (REQ-7.2). The desktop shell
// already serves the app from disk, so it needs no service worker.
if ('serviceWorker' in navigator && import.meta.env.PROD && !isDesktop()) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('Service worker registration failed:', err);
    });
  });
}
