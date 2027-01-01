import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

if (typeof navigator !== 'undefined' && typeof document !== 'undefined') {
  const ua = navigator.userAgent || '';
  const root = document.documentElement;
  if (/Android/i.test(ua)) root.classList.add('is-android');
  else if (/iPhone|iPad|iPod/i.test(ua)) root.classList.add('is-ios');
  else if (/Windows/i.test(ua)) root.classList.add('is-windows');
  if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
    root.classList.add('is-tauri');
  }
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
