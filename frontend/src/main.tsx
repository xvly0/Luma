import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/global.css';

// On Windows Desktop, if OS ISP DNS blocks streaming CDN images, transparently retry via local DoH proxy.
if (typeof window !== 'undefined' && window.location.hostname === '127.0.0.1') {
  window.addEventListener(
    'error',
    (ev) => {
      const target = ev.target;
      if (!(target instanceof HTMLImageElement)) return;
      if (target.dataset.dohRetried === '1') return;
      const src = target.currentSrc || target.getAttribute('src') || '';
      if (
        src.startsWith('https://') &&
        (src.includes('streamingcommunity') ||
          src.includes('vixcloud') ||
          src.includes('scws-content'))
      ) {
        target.dataset.dohRetried = '1';
        target.src = `/api/doh-proxy?url=${encodeURIComponent(src)}`;
      }
    },
    true
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
