import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './styles/tokens.css'
import './styles/dm.css'
import './styles/primitives-extra.css'
import App from './App.jsx'
import './styles/leibox-wait.css'
import './styles/leibox-upload.css'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
