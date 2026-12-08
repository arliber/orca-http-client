// Sends one request with Node's http/https (not fetch: a GET may carry a body, header names keep
// their case, and the socket's phases can be timed). Runs only in the worker.
import http from 'node:http'
import https from 'node:https'
import zlib from 'node:zlib'
import { performance } from 'node:perf_hooks'
import type { Socket } from 'node:net'
import type { SendFailure, SendInput, SendResult, SendSuccess, Timings } from '../protocol'
import { describeError } from './errors'

/** Body bytes returned to the editor; the bridge answers at most 1 MiB of JSON. */
export const BODY_LIMIT = 512 * 1024
/** Past this the download stops: the size is then "more than". */
const DOWNLOAD_LIMIT = 100 * 1024 * 1024
const MAX_REDIRECTS = 20
export const USER_AGENT = 'orca-http-client/0.1'

class Abort extends Error {
  constructor(readonly kind: 'timeout' | 'cancelled') {
    super(kind)
  }
}

type Exchange = {
  response: http.IncomingMessage
  socketTimings: Partial<Timings>
}

function hasHeader(headers: [string, string][], name: string): boolean {
  return headers.some(([key]) => key.toLowerCase() === name)
}

function headerObject(pairs: [string, string][]): http.OutgoingHttpHeaders {
  const out: Record<string, string | string[]> = {}
  for (const [name, value] of pairs) {
    const existing = Object.keys(out).find((key) => key.toLowerCase() === name.toLowerCase())
    if (existing === undefined) out[name] = value
    else out[existing] = ([] as string[]).concat(out[existing], value)
  }
  return out
}

function exchange(
  url: URL,
  method: string,
  headers: [string, string][],
  body: Buffer | null,
  signal: AbortSignal,
  started: number
): Promise<Exchange> {
  return new Promise((resolve, reject) => {
    const socketTimings: Partial<Timings> = {}
    const since = () => Math.round((performance.now() - started) * 10) / 10
    const transport = url.protocol === 'https:' ? https : http
    let request: http.ClientRequest
    try {
      request = transport.request(url, {
        method,
        headers: headerObject(headers),
        // A fresh connection per request, so the timings cover DNS, connect and TLS.
        agent: false
      })
    } catch (error) {
      reject(error)
      return
    }
    const onAbort = () => request.destroy(signal.reason instanceof Error ? signal.reason : new Abort('cancelled'))
    if (signal.aborted) {
      onAbort()
    } else {
      signal.addEventListener('abort', onAbort, { once: true })
    }
    request.on('socket', (socket: Socket) => {
      socket.once('lookup', () => (socketTimings.dns = since()))
      socket.once('connect', () => (socketTimings.connect = since()))
      socket.once('secureConnect', () => (socketTimings.tls = since()))
    })
    request.once('response', (response) => {
      socketTimings.firstByte = since()
      signal.removeEventListener('abort', onAbort)
      resolve({ response, socketTimings })
    })
    request.once('error', (error) => {
      signal.removeEventListener('abort', onAbort)
      reject(error)
    })
    if (body) request.end(body)
    else request.end()
  })
}

function decoder(encoding: string): NodeJS.ReadWriteStream | null {
  switch (encoding.trim().toLowerCase()) {
    case 'gzip':
    case 'x-gzip':
      return zlib.createGunzip()
    case 'deflate':
      return zlib.createInflate()
    case 'br':
      return zlib.createBrotliDecompress()
    default:
      return null
  }
}

type Read = { bytes: Buffer; size: number; encodedSize: number; truncated: boolean }

/** Reads the body (decompressed), keeping at most BODY_LIMIT bytes but counting all of them. */
function readBody(response: http.IncomingMessage, signal: AbortSignal): Promise<Read> {
  return new Promise((resolve, reject) => {
    const kept: Buffer[] = []
    let keptBytes = 0
    let size = 0
    let encodedSize = 0
    let stopped = false
    const encoding = String(response.headers['content-encoding'] ?? '')
    const unzip = encoding ? decoder(encoding) : null
    const source: NodeJS.ReadableStream = unzip ? response.pipe(unzip) : response
    const finish = (truncated: boolean) => {
      signal.removeEventListener('abort', onAbort)
      resolve({ bytes: Buffer.concat(kept), size, encodedSize, truncated })
    }
    const onAbort = () => {
      const reason = signal.reason instanceof Error ? signal.reason : new Abort('cancelled')
      response.destroy(reason)
      reject(reason)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    response.on('data', (chunk: Buffer) => {
      encodedSize += chunk.length
    })
    source.on('data', (chunk: Buffer) => {
      if (stopped) return
      size += chunk.length
      if (keptBytes < BODY_LIMIT) {
        const room = BODY_LIMIT - keptBytes
        kept.push(chunk.length > room ? chunk.subarray(0, room) : chunk)
        keptBytes += Math.min(room, chunk.length)
      }
      if (size > DOWNLOAD_LIMIT) {
        stopped = true
        response.destroy()
        finish(true)
      }
    })
    source.on('end', () => {
      if (!stopped) finish(size > keptBytes)
    })
    source.on('error', (error: Error) => {
      if (stopped) return
      stopped = true
      signal.removeEventListener('abort', onAbort)
      reject(error)
    })
    response.on('error', (error: Error) => {
      if (stopped) return
      stopped = true
      signal.removeEventListener('abort', onAbort)
      reject(error)
    })
  })
}

const TEXT_TYPES =
  /^text\/|[/+](json|xml|javascript|ecmascript|yaml|x-yaml|csv|graphql|html|x-www-form-urlencoded|svg\+xml)\b|^application\/(json|xml|javascript|x-ndjson|problem\+json)/i

function charsetOf(contentType: string): string | null {
  return /charset\s*=\s*"?([^";\s]+)/i.exec(contentType)?.[1] ?? null
}

function looksLikeText(bytes: Buffer): boolean {
  const sample = bytes.subarray(0, 4096)
  if (sample.includes(0)) return false
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(sample.length === bytes.length ? sample : trimUtf8(sample))
    return true
  } catch {
    return false
  }
}

/** Drops a multi-byte character cut at the end of a sample. */
function trimUtf8(bytes: Buffer): Buffer {
  let end = bytes.length
  for (let back = 1; back <= 3 && end - back >= 0; back++) {
    const byte = bytes[end - back]
    if ((byte & 0xc0) === 0xc0) return bytes.subarray(0, end - back)
    if ((byte & 0x80) === 0) break
  }
  return bytes
}

function decodeText(bytes: Buffer, contentType: string): string {
  const charset = charsetOf(contentType) ?? 'utf-8'
  try {
    return new TextDecoder(charset).decode(bytes)
  } catch {
    return new TextDecoder('utf-8').decode(bytes)
  }
}

function rawHeaders(response: http.IncomingMessage): [string, string][] {
  const out: [string, string][] = []
  for (let i = 0; i + 1 < response.rawHeaders.length; i += 2) {
    out.push([response.rawHeaders[i], response.rawHeaders[i + 1]])
  }
  return out
}

function fail(failure: Omit<SendFailure, 'ok'>): SendFailure {
  return { ok: false, ...failure }
}

/** Sends `input`, following redirects unless told not to, within `input.timeoutMs`. */
export async function send(input: SendInput, cancel: AbortSignal): Promise<SendResult> {
  const started = performance.now()
  const elapsed = () => Math.round((performance.now() - started) * 10) / 10
  let url: URL
  try {
    url = new URL(input.url)
  } catch {
    return fail({
      kind: 'invalid_url',
      title: `“${input.url}” isn't a valid URL`,
      hint: 'Write it with its scheme, like https://example.com/path.',
      timings: { total: 0 }
    })
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return fail({
      kind: 'invalid_url',
      title: `${url.protocol.replace(/:$/, '')} URLs can't be sent`,
      hint: 'Only http and https requests are supported.',
      timings: { total: 0 }
    })
  }
  let method = input.method.toUpperCase()
  if (method === 'GRAPHQL' || method === 'WEBSOCKET') {
    return fail({
      kind: 'invalid_request',
      title: `${method} requests aren't supported yet`,
      hint: 'Send it with the JetBrains HTTP Client, or rewrite it as a POST.',
      timings: { total: 0 }
    })
  }
  let headers = input.headers.filter(([name]) => name.trim() !== '')
  if (!hasHeader(headers, 'user-agent')) headers.push(['User-Agent', USER_AGENT])
  if (!hasHeader(headers, 'accept')) headers.push(['Accept', '*/*'])
  if (!hasHeader(headers, 'accept-encoding')) headers.push(['Accept-Encoding', 'gzip, deflate, br'])
  let body = input.body === null ? null : Buffer.from(input.body, 'utf8')
  const fitBody = () => {
    headers = headers.filter(([name]) => name.toLowerCase() !== 'content-length')
    if (body) headers.push(['Content-Length', String(body.length)])
  }
  fitBody()

  // One signal for cancel, timeout and the editor closing.
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Abort('timeout')), input.timeoutMs)
  const onCancel = () => controller.abort(new Abort('cancelled'))
  if (cancel.aborted) onCancel()
  else cancel.addEventListener('abort', onCancel, { once: true })

  const redirects: { status: number; url: string }[] = []
  let socketTimings: Partial<Timings> = {}
  try {
    for (;;) {
      // Phases are timed from the start of the final hop; `total` covers every hop.
      const result = await exchange(url, method, headers, body, controller.signal, performance.now())
      socketTimings = result.socketTimings
      const { response } = result
      const status = response.statusCode ?? 0
      const location = response.headers.location
      if (input.followRedirects && location && [301, 302, 303, 307, 308].includes(status)) {
        response.resume()
        if (redirects.length >= MAX_REDIRECTS) {
          return fail({
            kind: 'protocol',
            title: `More than ${MAX_REDIRECTS} redirects`,
            hint: 'The server keeps redirecting; add `# @no-redirect` to see the first answer.',
            timings: { ...socketTimings, total: elapsed() }
          })
        }
        const next = new URL(location, url)
        redirects.push({ status, url: next.toString() })
        if (status === 303 || ((status === 301 || status === 302) && method === 'POST')) {
          if (method !== 'HEAD') method = 'GET'
          body = null
          headers = headers.filter(([name]) => !/^content-(type|length)$/i.test(name))
          fitBody()
        }
        if (next.origin !== url.origin) {
          // As browsers and curl do: credentials don't follow a redirect to another origin.
          headers = headers.filter(([name]) => !/^(authorization|cookie|host)$/i.test(name))
        }
        url = next
        continue
      }
      const read = method === 'HEAD' ? null : await readBody(response, controller.signal)
      const contentType = String(response.headers['content-type'] ?? '')
      const bytes = read?.bytes ?? Buffer.alloc(0)
      const isText = contentType ? TEXT_TYPES.test(contentType) || (!/^(image|audio|video|font)\//i.test(contentType) && looksLikeText(bytes)) : looksLikeText(bytes)
      const success: SendSuccess = {
        ok: true,
        status,
        statusText: response.statusMessage ?? '',
        httpVersion: response.httpVersion,
        url: url.toString(),
        redirects,
        headers: rawHeaders(response),
        contentType,
        bodyEncoding: isText ? 'text' : 'base64',
        body: isText ? decodeText(bytes, contentType) : bytes.toString('base64'),
        size: read?.size ?? 0,
        encodedSize: read?.encodedSize ?? 0,
        truncated: read?.truncated ?? false,
        timings: { ...socketTimings, total: elapsed() }
      }
      return success
    }
  } catch (error) {
    const reason = controller.signal.aborted ? controller.signal.reason : error
    const kind = reason instanceof Abort ? reason.kind : null
    return fail({
      ...describeError(reason, { url, timeoutMs: input.timeoutMs, abort: kind }),
      timings: { ...socketTimings, total: elapsed() }
    })
  } finally {
    clearTimeout(timer)
    cancel.removeEventListener('abort', onCancel)
  }
}
