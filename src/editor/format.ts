// Small pure formatting helpers for the editor.
import type { ResolvedRequest } from '../model/variables'

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function formatMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`
  return `${Math.floor(ms / 60_000)} m ${Math.round((ms % 60_000) / 1000)} s`
}

export function statusClass(status: number): 'ok' | 'redirect' | 'client' | 'server' | 'info' {
  if (status >= 500) return 'server'
  if (status >= 400) return 'client'
  if (status >= 300) return 'redirect'
  if (status >= 200) return 'ok'
  return 'info'
}

/** Pretty-printed JSON, or null when the text isn't JSON. */
export function prettyJson(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed || !/^[[{"\d-]|^(true|false|null)$/.test(trimmed)) return null
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2)
  } catch {
    return null
  }
}

/** Formats a request body that is JSON, keeping `{{variables}}` that sit where values go. */
export function formatJsonBody(body: string): string | null {
  const direct = prettyJson(body)
  if (direct !== null) return direct
  // Swap bare {{vars}} (outside strings) for placeholders, format, swap back.
  const vars: string[] = []
  const swapped = body.replace(/("(?:[^"\\]|\\.)*")|\{\{[^{}]*\}\}/g, (match, string) => {
    if (string) return string
    vars.push(match)
    return `"\u0000${vars.length - 1}\u0000"`
  })
  const formatted = prettyJson(swapped)
  if (formatted === null) return null
  return formatted.replace(/"\\u0000(\d+)\\u0000"/g, (_, i) => vars[Number(i)])
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

export function toCurl(request: ResolvedRequest): string {
  const parts = ['curl']
  if (request.method !== 'GET') parts.push('-X', request.method)
  parts.push(shellQuote(request.url))
  for (const [name, value] of request.headers) parts.push('-H', shellQuote(`${name}: ${value}`))
  if (request.body !== null) parts.push('--data-raw', shellQuote(request.body))
  return parts.join(' \\\n  ').replace(/^curl \\\n {2}/, 'curl ')
}

/** Copies through a hidden textarea: frames can't use navigator.clipboard. Needs a click. */
export function copyText(text: string): boolean {
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.cssText = 'position:fixed;top:-1000px;opacity:0'
  const previous = document.activeElement as HTMLElement | null
  document.body.appendChild(area)
  area.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  area.remove()
  previous?.focus?.()
  return ok
}

export const COMMON_HEADERS = [
  'Accept',
  'Accept-Encoding',
  'Accept-Language',
  'Authorization',
  'Cache-Control',
  'Content-Type',
  'Cookie',
  'If-Match',
  'If-None-Match',
  'Origin',
  'Referer',
  'User-Agent',
  'X-API-Key',
  'X-Request-ID'
]

export const CONTENT_TYPES: { label: string; value: string | null }[] = [
  { label: 'None', value: null },
  { label: 'JSON', value: 'application/json' },
  { label: 'Text', value: 'text/plain' },
  { label: 'XML', value: 'application/xml' },
  { label: 'Form', value: 'application/x-www-form-urlencoded' },
  { label: 'GraphQL', value: 'application/graphql' }
]
