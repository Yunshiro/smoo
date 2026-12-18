import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { ToastProvider } from './components/Toast/Toast'
import 'katex/dist/katex.min.css'
import './styles/global.css'

if (window.smoo?.platform) {
  document.documentElement.dataset.platform = window.smoo.platform
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <App />
    </ToastProvider>
  </StrictMode>,
)
