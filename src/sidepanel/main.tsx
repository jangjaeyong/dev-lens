import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initializeUiLanguage } from '@shared/uiLanguage';
import { App } from './App';
import './styles/global.css';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('DevLens Side Panel root element not found.');
}

void initializeUiLanguage();
createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
