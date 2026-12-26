import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createClient } from './game/client';
import { pwa } from './pwa';
import { App } from './ui/App';

pwa.start();
const client = createClient();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App client={client} />
  </StrictMode>,
);
