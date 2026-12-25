import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createClient } from './game/client';
import { App } from './ui/App';

const client = createClient();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App client={client} />
  </StrictMode>,
);
