import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@web/ui/theme.css';
import '@web/map/map.css';
import './app.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
