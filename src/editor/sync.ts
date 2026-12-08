// The only code that talks to Orca about the document: Orca's session sends edits (debounced, one
// in flight), keeps unsaved typing, and calls mergeHttp when the file changes outside the editor.
import { mergeHttp } from '../model/merge'

export function start() {
  const document = orca.document
  if (!document) throw new Error('this file runs as a custom editor')
  if (!('session' in document)) throw new Error('needs a newer Orca: update Orca to use the HTTP Client editor')
  return document.session<string>({ merge: mergeHttp, debounceMs: 200 })
}
