import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './index.css';

function setupUserInvalidAndAriaSync(): void {
  const syncAria = (el: EventTarget | null) => {
    if (!(el instanceof HTMLElement)) return;
    if (!('checkValidity' in el)) return;
    try {
      if (CSS.supports('selector(:user-invalid)')) {
        el.setAttribute('aria-invalid', el.matches(':user-invalid') ? 'true' : 'false');
      }
    } catch {
      // ignore unsupported pseudo-class
    }
  };

  document.addEventListener('blur', (e) => syncAria(e.target), true);
  document.addEventListener('input', (e) => {
    if (e.target instanceof HTMLElement && e.target.hasAttribute('aria-invalid')) {
      syncAria(e.target);
    }
  });

  // Fallback WeakMap tracker if browser lacks CSS :user-invalid
  if (!CSS.supports('selector(:user-invalid)')) {
    const dirtyState = new WeakMap<HTMLElement, { hasInteracted: boolean; hasBlurred: boolean }>();
    const updateFallback = (input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) => {
      const isValid = input.checkValidity();
      input.classList.toggle('user-invalid-fallback', !isValid);
      if (!isValid) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    };

    document.addEventListener(
      'blur',
      (e) => {
        const t = e.target;
        if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) {
          const st = dirtyState.get(t) || { hasInteracted: false, hasBlurred: false };
          st.hasBlurred = true;
          dirtyState.set(t, st);
          if (st.hasInteracted) updateFallback(t);
        }
      },
      true
    );

    document.addEventListener('input', (e) => {
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) {
        const st = dirtyState.get(t) || { hasInteracted: false, hasBlurred: false };
        st.hasInteracted = true;
        dirtyState.set(t, st);
        if (st.hasBlurred) updateFallback(t);
      }
    });
  }
}

async function bootstrapClient(): Promise<void> {
  // 1. Conditionally load Temporal polyfill when native Temporal is unavailable
  if (typeof (globalThis as any).Temporal === 'undefined') {
    const mod = await import('temporal-polyfill');
    (globalThis as any).Temporal = mod.Temporal;
  }

  // 2. Conditionally load Popover polyfill only when native support is missing
  if (!('popover' in HTMLElement.prototype)) {
    await import('@oddbird/popover-polyfill');
  }

  setupUserInvalidAndAriaSync();

  // 3. Register PWA Service Worker for installable Android / Web app shell
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

bootstrapClient();
