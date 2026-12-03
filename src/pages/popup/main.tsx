import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../../../pass-fe/web/src/styles.css'
import '../ext.css'
import { applyTheme } from '../theme'
import { App } from './App'

// The same page is the toolbar popup and (with ?panel=1) Chrome's side panel / Firefox's sidebar
if (new URLSearchParams(location.search).has('panel')) document.body.classList.add('panel')
void applyTheme()
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
