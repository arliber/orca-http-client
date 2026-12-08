// The custom editor's entry: styles, Orca's editor font, the document session, then the app.
import { createApp } from './app'
import { css } from './style'
import { start } from './sync'

type Typography = {
  cssFontFamily: string
  fontSize: number
  lineHeight: number
  fontLigatures: boolean
}

const style = document.createElement('style')
style.textContent = css
document.head.append(style)

/** Code (URL, bodies, responses) uses the font of Orca's own file editor. */
function applyTypography(typography: Typography) {
  const rootStyle = document.documentElement.style
  rootStyle.setProperty('--code-font', typography.cssFontFamily)
  const size = Math.min(16, Math.max(11, typography.fontSize))
  rootStyle.setProperty('--code-size', `${size}px`)
  // Monaco's lineHeight: 0 is automatic, below 8 a multiple of the size, else pixels.
  const lh = typography.lineHeight
  rootStyle.setProperty('--code-lh', lh <= 0 ? '1.55' : lh < 8 ? String(lh) : `${lh}px`)
  rootStyle.setProperty('--code-ligatures', typography.fontLigatures ? 'normal' : 'none')
}

async function followTypography() {
  if (!orca.host.has('editor.readTypography')) return
  try {
    applyTypography(await orca.host.call('editor.readTypography'))
    orca.on('editor.typography.changed', applyTypography)
  } catch {
    // Keep the defaults from the stylesheet.
  }
}

const root = document.getElementById('root') ?? document.body.appendChild(document.createElement('div'))
try {
  const [doc] = await Promise.all([start(), followTypography()])
  createApp(root, doc)
} catch (error) {
  root.innerHTML = ''
  const message = document.createElement('div')
  message.className = 'blank'
  message.style.cssText = 'height:100vh;padding:24px;text-align:center'
  message.textContent = error instanceof Error ? error.message : String(error)
  root.append(message)
}
