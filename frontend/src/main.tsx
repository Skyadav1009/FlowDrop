import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import '@fontsource-variable/inter'
import { App } from './App'
import { AccountProvider } from './context/account'
import { SourceContext } from './context/sources'
import './styles.css'

const sources = new Map<string, File>()
createRoot(document.getElementById('root')!).render(
  <BrowserRouter><AccountProvider><SourceContext.Provider value={sources}>
    <App />
  </SourceContext.Provider></AccountProvider></BrowserRouter>,
)
