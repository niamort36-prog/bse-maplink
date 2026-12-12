import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initI18n } from './i18n';
import { useSettings } from './state/settings';
import { App } from './app/App';
import { startAppUpdates } from './platform/appUpdate';
import './ui/theme.css';
import './map/map.css';

initI18n(useSettings.getState().language);
// App Android (D66) : version web la plus récente publiée sur le site.
void startAppUpdates();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
