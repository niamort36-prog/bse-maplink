import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initI18n } from './i18n';
import { useSettings } from './state/settings';
import { App } from './app/App';
import './ui/theme.css';
import './map/map.css';

initI18n(useSettings.getState().language);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
