import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';
import './styles/theme.css';
import './styles/ui.css';
import './styles/pages.css';
import './styles/route.css';
import './styles/explained.css';
import './styles/systems.css';
import './styles/demo.css';
import './styles/workspaces.css';
import './styles/show.css';
import './styles/guide.css';
import './styles/middle.css';
import './styles/narrow.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
