// The plugin's worker: the editor frame has no network, so it asks here. Orca starts it on the
// editor's first `plugin.request` and transpiles this file when it loads: no build step.
import type { OrcaWorkerApi } from 'orca/worker'
import { send } from './http/send'
import './protocol'

export default function activate(orca: OrcaWorkerApi): void {
  const inFlight = new Map<string, AbortController>()

  orca.panels.handle('http.send', async (input, { signal }) => {
    const controller = new AbortController()
    inFlight.get(input.id)?.abort()
    inFlight.set(input.id, controller)
    // The bridge's own deadline, or the editor closing, cancels the request too.
    const onClose = () => controller.abort()
    signal.addEventListener('abort', onClose, { once: true })
    try {
      return await send(input, controller.signal)
    } finally {
      signal.removeEventListener('abort', onClose)
      if (inFlight.get(input.id) === controller) inFlight.delete(input.id)
    }
  })

  orca.panels.handle('http.cancel', ({ id }) => {
    const controller = inFlight.get(id)
    controller?.abort()
    return { cancelled: controller !== undefined }
  })
}
