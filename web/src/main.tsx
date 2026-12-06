import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from 'next-themes'

import './index.css'
import App from './App.tsx'
import { DiagramViewerProvider } from '@/lib/diagramViewer'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider
      attribute="class"
      defaultTheme="dark"
      forcedTheme="dark"
      enableSystem={false}
    >
      {/* Above App so the fixture routes get the viewer too. */}
      <DiagramViewerProvider>
        <App />
      </DiagramViewerProvider>
    </ThemeProvider>
  </StrictMode>,
)
