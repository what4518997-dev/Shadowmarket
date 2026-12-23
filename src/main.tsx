import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Light-first: apply the saved theme before first paint (defaults to light).
try {
  const stored = localStorage.getItem('shadowmarket_theme');
  if (stored !== 'dark') {
    document.documentElement.classList.add('theme-light');
  }
} catch {
  document.documentElement.classList.add('theme-light');
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
