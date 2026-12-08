// Syntax colouring as HTML strings: JSON, `{{variables}}` and URLs. The output keeps every
// character of the input, so it can sit exactly under a transparent textarea or input.

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'))
}

/** Whether `{{name}}` resolves: known file variable or supported built-in. */
export type VariableCheck = (expression: string) => boolean

const VAR = /\{\{[^{}]*\}\}/g

function varSpan(raw: string, check?: VariableCheck): string {
  const ok = check ? check(raw.slice(2, -2).trim()) : true
  return `<span class="tok-var${ok ? '' : ' tok-missing'}">${escapeHtml(raw)}</span>`
}

/** Escapes text and marks its `{{variables}}`. */
export function highlightVars(text: string, check?: VariableCheck): string {
  let out = ''
  let at = 0
  for (const match of text.matchAll(VAR)) {
    out += escapeHtml(text.slice(at, match.index)) + varSpan(match[0], check)
    at = match.index! + match[0].length
  }
  return out + escapeHtml(text.slice(at))
}

const JSON_TOKEN =
  /("(?:[^"\\\n]|\\.)*"?)(\s*:)?|(\{\{[^{}]*\}\})|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|\b(true|false|null)\b|([{}[\],])/g

/** JSON colours; tolerant of half-typed JSON and of `{{variables}}` anywhere. */
export function highlightJson(text: string, check?: VariableCheck): string {
  let out = ''
  let at = 0
  for (const match of text.matchAll(JSON_TOKEN)) {
    const [whole, string, colon, variable, number, literal, punct] = match
    out += highlightVars(text.slice(at, match.index), check)
    if (string !== undefined) {
      const cls = colon ? 'tok-key' : 'tok-string'
      out += `<span class="${cls}">${highlightVars(string, check)}</span>${colon ? escapeHtml(colon) : ''}`
    } else if (variable !== undefined) {
      out += varSpan(variable, check)
    } else if (number !== undefined) {
      out += `<span class="tok-number">${escapeHtml(number)}</span>`
    } else if (literal !== undefined) {
      out += `<span class="tok-literal">${literal}</span>`
    } else if (punct !== undefined) {
      out += `<span class="tok-punct">${escapeHtml(punct)}</span>`
    } else {
      out += escapeHtml(whole)
    }
    at = match.index! + whole.length
  }
  return out + highlightVars(text.slice(at), check)
}

const XML_TOKEN = /(<\/?[\w:.-]+)|(\/?>)|([\w:.-]+)(=)("[^"]*"|'[^']*')|(<!--[\s\S]*?-->)/g

export function highlightXml(text: string, check?: VariableCheck): string {
  let out = ''
  let at = 0
  for (const match of text.matchAll(XML_TOKEN)) {
    const [whole, open, close, attr, eq, value, comment] = match
    out += highlightVars(text.slice(at, match.index), check)
    if (open !== undefined || close !== undefined) out += `<span class="tok-key">${escapeHtml(whole)}</span>`
    else if (attr !== undefined) {
      out += `<span class="tok-literal">${escapeHtml(attr)}</span>${eq}<span class="tok-string">${highlightVars(value, check)}</span>`
    } else if (comment !== undefined) out += `<span class="tok-comment">${escapeHtml(comment)}</span>`
    at = match.index! + whole.length
  }
  return out + highlightVars(text.slice(at), check)
}

/** URL colours: variables, and the query's `?`, `&` and `=` quieter than the rest. */
export function highlightUrl(text: string, check?: VariableCheck): string {
  const q = text.indexOf('?')
  if (q === -1) return highlightVars(text, check)
  const query = text
    .slice(q + 1)
    .split('&')
    .map((pair) => {
      const eq = pair.indexOf('=')
      if (eq === -1) return `<span class="tok-param">${highlightVars(pair, check)}</span>`
      return (
        `<span class="tok-param">${highlightVars(pair.slice(0, eq), check)}</span>` +
        `<span class="tok-punct">=</span>${highlightVars(pair.slice(eq + 1), check)}`
      )
    })
    .join('<span class="tok-punct">&amp;</span>')
  return `${highlightVars(text.slice(0, q), check)}<span class="tok-punct">?</span>${query}`
}

export type BodyLanguage = 'json' | 'xml' | 'text'

export function bodyLanguage(contentType: string, body: string): BodyLanguage {
  if (/json/i.test(contentType)) return 'json'
  if (/xml|html/i.test(contentType)) return 'xml'
  const start = body.trimStart()[0]
  if (start === '{' || start === '[') return 'json'
  if (start === '<' && !/^<\s/.test(body.trimStart())) return 'xml'
  return 'text'
}

export function highlightBody(text: string, language: BodyLanguage, check?: VariableCheck): string {
  if (text.length > 200_000) return highlightVars(text, check)
  if (language === 'json') return highlightJson(text, check)
  if (language === 'xml') return highlightXml(text, check)
  return highlightVars(text, check)
}
