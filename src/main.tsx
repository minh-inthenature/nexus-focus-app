import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@/app/App';
import { getPlatform } from '@/platform';
import '@/styles/index.css';

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('Root mount element #root was not found in index.html.');
}

const platform = getPlatform();
void platform.lifecycle.registerServiceWorkerIfSupported();
platform.lifecycle.installExternalLinkHandler();

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
