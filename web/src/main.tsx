import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initI18n } from './i18n';
import { useSettings } from './state/settings';
import { App } from './app/App';
import { startAppUpdates } from './platform/appUpdate';
import { watchNotch } from './platform/notch';
import './ui/theme.css';
import './map/map.css';

initI18n(useSettings.getState().language);
// Apps Android et iPhone (D66, D67) : version web la plus récente publiée sur le site.
void startAppUpdates();
watchNotch();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
