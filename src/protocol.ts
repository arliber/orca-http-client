// The editor <-> worker contract, declared once: src/editor and src/worker.ts both read it.
// The editor frame has no network, so every request goes through the worker's `http.send`.
export {}

/** A request after variable substitution: exactly what goes on the wire. */
export type SendInput = {
  /** Chosen by the editor; `http.cancel` names it. */
  id: string
  method: string
  url: string
  /** In file order; duplicates allowed. */
  headers: [string, string][]
  /** UTF-8 text, or null for no body. */
  body: string | null
  /** Whole exchange, connect to last body byte. */
  timeoutMs: number
  followRedirects: boolean
}

export type Timings = {
  /** Milliseconds from the start of the final request (after redirects); absent when that phase
   *  didn't happen. */
  dns?: number
  connect?: number
  tls?: number
  /** First response byte. */
  firstByte?: number
  /** From the first request to the last body byte, redirects included. */
  total: number
}

export type SendSuccess = {
  ok: true
  status: number
  statusText: string
  httpVersion: string
  /** The URL that answered, after redirects. */
  url: string
  redirects: { status: number; url: string }[]
  /** As received: original case, duplicates kept. */
  headers: [string, string][]
  contentType: string
  /** `text` bodies are decoded with the response charset; others are base64. */
  bodyEncoding: 'text' | 'base64'
  body: string
  /** Decoded (after content-encoding) body size in bytes. */
  size: number
  /** Bytes on the wire for the body, before decompression. */
  encodedSize: number
  /** The body was cut to fit the editor bridge; `size` is still the full size. */
  truncated: boolean
  timings: Timings
}

export type SendErrorKind =
  | 'invalid_url'
  | 'invalid_request'
  | 'dns'
  | 'refused'
  | 'connection'
  | 'tls'
  | 'timeout'
  | 'cancelled'
  | 'protocol'
  | 'unknown'

export type SendFailure = {
  ok: false
  kind: SendErrorKind
  /** One line for a person: "Couldn't resolve host api.example.com". */
  title: string
  /** What to check next. */
  hint?: string
  /** The system error code, e.g. ENOTFOUND or CERT_HAS_EXPIRED. */
  code?: string
  /** The raw error message. */
  detail?: string
  timings: Timings
}

export type SendResult = SendSuccess | SendFailure

declare module 'orca' {
  interface PluginRequests {
    /** Sends one HTTP request from the worker and answers with the response or why it failed. */
    'http.send': { input: SendInput; output: SendResult }
    /** Aborts the in-flight `http.send` with this id; `cancelled` is false when none was running. */
    'http.cancel': { input: { id: string }; output: { cancelled: boolean } }
  }
}
