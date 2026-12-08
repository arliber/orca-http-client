// Query strings as the person wrote them: no encoding or decoding, so `{{vars}}` and `%20` stay
// exactly as typed.

export type QueryParam = {
  key: string
  value: string
  /** `?flag` has no `=`; kept that way when untouched. */
  hasValue: boolean
}

export type SplitUrl = {
  /** Everything before `?`. */
  base: string
  params: QueryParam[]
  /** `#fragment`, with the `#`; '' when none. */
  fragment: string
  /** The URL had a `?` (even with nothing after it). */
  hasQuery: boolean
}

export function splitUrl(url: string): SplitUrl {
  let rest = url
  let fragment = ''
  const hash = rest.indexOf('#')
  if (hash !== -1) {
    fragment = rest.slice(hash)
    rest = rest.slice(0, hash)
  }
  const question = rest.indexOf('?')
  if (question === -1) return { base: rest, params: [], fragment, hasQuery: false }
  const base = rest.slice(0, question)
  const query = rest.slice(question + 1)
  const params = query === '' ? [] : query.split('&').map(parseParam)
  return { base, params, fragment, hasQuery: true }
}

function parseParam(part: string): QueryParam {
  const eq = part.indexOf('=')
  if (eq === -1) return { key: part, value: '', hasValue: false }
  return { key: part.slice(0, eq), value: part.slice(eq + 1), hasValue: true }
}

export function formatParam(param: QueryParam): string {
  return param.hasValue || param.value !== '' ? `${param.key}=${param.value}` : param.key
}

export function joinUrl(parts: SplitUrl): string {
  const query = parts.params.map(formatParam).join('&')
  const q = parts.params.length > 0 ? `?${query}` : ''
  return `${parts.base}${q}${parts.fragment}`
}

/** The URL with its params replaced. */
export function withParams(url: string, params: QueryParam[]): string {
  const parts = splitUrl(url)
  return joinUrl({ ...parts, params })
}
