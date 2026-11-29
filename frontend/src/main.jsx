import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'

// The type family, bundled so the app needs nothing from outside the server:
// Inter for text, Plus Jakarta Sans for headings, Plex Mono for codes.
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/plus-jakarta-sans/600.css'
import '@fontsource/plus-jakarta-sans/700.css'
import '@fontsource/plus-jakarta-sans/800.css'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'

import App from './App.jsx'
import { ToastProvider } from './components/Toast.jsx'
import { AuthProvider } from './lib/auth.jsx'
import { chooseApp } from './lib/install.js'
import './styles.css'

// Before the browser reads the manifest and decides what "Install" would install:
// on a borrower page that is "My loans", not the staff system. (App.jsx keeps it
// right as the address changes.)
chooseApp(window.location.pathname)

// Pages are fetched on first use (see App.jsx). After a release, a tab opened
// before it asks for chunk names that no longer exist; reloading picks up the
// new index and its new names. Once a minute at most, so a chunk that is truly
// missing shows its error instead of reloading for ever.
window.addEventListener('vite:preloadError', (event) => {
  const KEY = 'lms-reloaded-for-chunk'
  try {
    const last = Number(sessionStorage.getItem(KEY) || 0)
    if (Date.now() - last < 60_000) return
    sessionStorage.setItem(KEY, String(Date.now()))
  } catch {
    return
  }
  event.preventDefault()
  window.location.reload()
})

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
)
