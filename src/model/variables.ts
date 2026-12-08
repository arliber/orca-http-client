// `{{name}}` substitution with the file's own `@name = value` variables and the common built-ins
// of REST Client (`$guid`, `$timestamp`, `$randomInt`, `$datetime`) and the JetBrains HTTP Client
// (`$uuid`, `$isoTimestamp`, `$random.*`). Environments, `$processEnv`, `$dotenv` and request
// variables (`{{login.response.body.token}}`) are not supported yet and stay unresolved.
import type { HttpFile, Request } from './parse'

export type Environment = {
  now?: () => Date
  random?: () => number
  uuid?: () => string
}

export type Substitution = {
  text: string
  /** Names left as `{{...}}`, each once, in order of appearance. */
  unresolved: string[]
}

const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g
const MAX_DEPTH = 16

/** File variables by name; a later definition wins over an earlier one. */
export function fileVariables(file: HttpFile): Map<string, string> {
  const map = new Map<string, string>()
  for (const variable of file.variables) map.set(variable.name, variable.value)
  return map
}

function defaultUuid(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (c?.randomUUID) return c.randomUUID()
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16))
  hex[12] = '4'
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)
  const s = hex.join('')
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`
}

export function substitute(
  input: string,
  variables: Map<string, string>,
  environment: Environment = {}
): Substitution {
  const unresolved: string[] = []
  const env = {
    now: environment.now ?? (() => new Date()),
    random: environment.random ?? Math.random,
    uuid: environment.uuid ?? defaultUuid
  }
  const miss = (name: string) => {
    if (!unresolved.includes(name)) unresolved.push(name)
  }
  const expand = (text: string, stack: string[]): string =>
    text.replace(PLACEHOLDER, (whole, expression: string) => {
      if (expression === '') return whole
      if (expression.startsWith('$')) {
        const value = builtin(expression, env)
        if (value === null) miss(expression)
        return value ?? whole
      }
      // `{{%name}}` percent-encodes the value (REST Client).
      const encode = expression.startsWith('%')
      const name = encode ? expression.slice(1).trim() : expression
      const value = variables.get(name)
      if (value === undefined || stack.includes(name) || stack.length >= MAX_DEPTH) {
        miss(name)
        return whole
      }
      const expanded = expand(value, [...stack, name])
      return encode ? encodeURIComponent(expanded) : expanded
    })
  return { text: expand(input, []), unresolved }
}

type Env = { now: () => Date; random: () => number; uuid: () => string }

const OFFSET_UNITS: Record<string, number> = {
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000
}

/** `-1 d`, `2 h`: REST Client's date offsets. Months and years count calendar units. */
function applyOffset(date: Date, amount: string | undefined, unit: string | undefined): Date | null {
  if (amount === undefined) return date
  const n = Number(amount)
  if (!Number.isFinite(n) || unit === undefined) return null
  const result = new Date(date.getTime())
  if (unit === 'y') result.setUTCFullYear(result.getUTCFullYear() + n)
  else if (unit === 'M') result.setUTCMonth(result.getUTCMonth() + n)
  else if (OFFSET_UNITS[unit] !== undefined) result.setTime(result.getTime() + n * OFFSET_UNITS[unit])
  else return null
  return result
}

function localIso(date: Date): string {
  const pad = (n: number, width = 2) => String(Math.abs(n)).padStart(width, '0')
  const offset = -date.getTimezoneOffset()
  const sign = offset >= 0 ? '+' : '-'
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `.${pad(date.getMilliseconds(), 3)}${sign}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`
  )
}

function randomString(length: number, alphabet: string, random: () => number): string {
  let out = ''
  for (let i = 0; i < length; i++) out += alphabet[Math.floor(random() * alphabet.length)]
  return out
}

const LOWER = 'abcdefghijklmnopqrstuvwxyz'
const LETTERS = LOWER + LOWER.toUpperCase()

function builtin(expression: string, env: Env): string | null {
  const [head, ...args] = expression.trim().split(/\s+/)
  switch (head) {
    case '$guid':
    case '$uuid':
    case '$random.uuid':
      return env.uuid()
    case '$timestamp': {
      const date = applyOffset(env.now(), args[0], args[1])
      return date ? String(Math.floor(date.getTime() / 1000)) : null
    }
    case '$isoTimestamp':
      return env.now().toISOString()
    case '$datetime':
    case '$localDatetime': {
      const format = args[0]
      const date = applyOffset(env.now(), args[1], args[2])
      if (!date) return null
      const local = head === '$localDatetime'
      if (format === 'iso8601') return local ? localIso(date) : date.toISOString()
      if (format === 'rfc1123') return date.toUTCString()
      return null // custom formats ("DD-MM-YYYY") are not supported yet
    }
    case '$randomInt': {
      const min = Number(args[0])
      const max = Number(args[1])
      if (!Number.isInteger(min) || !Number.isInteger(max) || max <= min) return null
      return String(min + Math.floor(env.random() * (max - min)))
    }
  }
  // JetBrains: $random.integer(1, 10), $random.float(0, 1), $random.alphabetic(8), ...
  const call = /^\$random\.(\w+)(?:\(([^)]*)\))?$/.exec(expression.replace(/\s+/g, ''))
  if (!call) return null
  const params = call[2] ? call[2].split(',').map(Number) : []
  switch (call[1]) {
    case 'integer': {
      const [min = 0, max = 1000] = params
      if (!Number.isInteger(min) || !Number.isInteger(max) || max <= min) return null
      return String(min + Math.floor(env.random() * (max - min)))
    }
    case 'float': {
      const [min = 0, max = 1000] = params
      if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return null
      return String(min + env.random() * (max - min))
    }
    case 'alphabetic':
      return randomString(params[0] || 10, LETTERS, env.random)
    case 'alphanumeric':
      return randomString(params[0] || 10, LETTERS + '0123456789_', env.random)
    case 'hexadecimal':
      return randomString(params[0] || 10, '0123456789abcdef', env.random)
    case 'email':
      return `${randomString(8, LOWER, env.random)}@${randomString(6, LOWER, env.random)}.com`
  }
  return null
}

export type ResolvedRequest = {
  method: string
  url: string
  headers: [string, string][]
  body: string | null
  unresolved: string[]
}

/** The request as it would be sent: enabled headers only, every `{{...}}` substituted. */
export function resolveRequest(
  request: Request,
  variables: Map<string, string>,
  environment: Environment = {}
): ResolvedRequest {
  const unresolved: string[] = []
  const take = (text: string) => {
    const result = substitute(text, variables, environment)
    for (const name of result.unresolved) if (!unresolved.includes(name)) unresolved.push(name)
    return result.text
  }
  const headers = request.headers
    .filter((header) => header.enabled)
    .map((header): [string, string] => [take(header.name), take(header.value)])
  const url = absoluteUrl(take(request.url), headers)
  const body = request.bodyEnd > request.bodyStart ? take(request.body) : null
  return { method: request.method, url, headers, body, unresolved }
}

/**
 * REST Client and JetBrains accept `example.com/x` (http assumed) and `/x` with a `Host` header.
 */
export function absoluteUrl(url: string, headers: [string, string][]): string {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) return url
  if (url.startsWith('/')) {
    const host = headers.find(([name]) => name.toLowerCase() === 'host')?.[1].trim()
    if (!host) return url
    return `${/:443$/.test(host) ? 'https' : 'http'}://${host.replace(/:443$/, '')}${url}`
  }
  return `http://${url}`
}
