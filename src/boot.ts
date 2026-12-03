import './style.css'
import './alerts.css'
import { bootSettings } from './settings-bridge'

// L'interface n'est montée qu'une fois les réglages reçus du processus principal.
bootSettings(window.neural).then(() => import('./main'))
