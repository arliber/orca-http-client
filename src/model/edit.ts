// Edits to .http text. Each one parses, then splices only the lines it changes, so everything
// else in the file (other requests, comments, unknown lines, end-of-line style) stays byte for
// byte. Each returns the new text; the text is unchanged when the edit doesn't apply.
import {
  HEADER_NAME,
  bare,
  parse,
  parseRequestLine,
  type HttpFile,
  type Request
} from './parse'
import { splitUrl, withParams, type QueryParam } from './url'

/** Replaces lines [start, end) with `contents` (lines without end-of-line). */
export function splice(file: HttpFile, start: number, end: number, contents: string[]): string {
  const lines = file.lines.slice()
  const eol = file.eol
  const rendered = contents.map((content) => content + eol)
  const last = lines.length - 1
  const lastHasEol = last < 0 || /\n$/.test(lines[last])
  if (!lastHasEol) {
    if (end > last && start <= last && rendered.length > 0) {
      // Replacing the final line: the file still ends without an end-of-line.
      rendered[rendered.length - 1] = contents[contents.length - 1]
    } else if (start === lines.length && rendered.length > 0) {
      // Appending after a final line without one: give it one, and keep the file's style.
      lines[last] += eol
      rendered[rendered.length - 1] = contents[contents.length - 1]
    }
  }
  lines.splice(start, end - start, ...rendered)
  return lines.join('')
}

function replaceLine(file: HttpFile, index: number, content: string): string {
  if (bare(file.lines[index]) === content) return file.text
  return splice(file, index, index + 1, [content])
}

function httpRequest(file: HttpFile, index: number): Request | null {
  const request = file.requests[index]
  return request && request.kind === 'http' ? request : null
}

function isBlankLine(line: string | undefined): boolean {
  return line !== undefined && bare(line).trim() === ''
}

// ---- Request line --------------------------------------------------------------------------

export function setMethod(text: string, index: number, method: string): string {
  const file = parse(text)
  const request = httpRequest(file, index)
  method = method.trim().toUpperCase()
  if (!request || !/^[A-Z]+$/.test(method)) return text
  if (method === request.method && (request.methodExplicit || method === 'GET')) return text
  const parts = parseRequestLine(bare(file.lines[request.requestLine]))
  const gap = parts.methodExplicit ? parts.gap : ' '
  const version = parts.httpVersion ? `${parts.versionGap}${parts.httpVersion}` : ''
  return replaceLine(file, request.requestLine, `${parts.indent}${method}${gap}${parts.url}${version}`)
}

/** Sets the whole URL. A request that spread its query over continuation lines keeps doing so. */
export function setUrl(text: string, index: number, url: string): string {
  const file = parse(text)
  const request = httpRequest(file, index)
  url = url.trim()
  if (!request || url === '' || url === request.url) return text
  const parts = parseRequestLine(bare(file.lines[request.requestLine]))
  const method = parts.methodExplicit ? `${parts.method}${parts.gap}` : ''
  const version = parts.httpVersion ? `${parts.versionGap}${parts.httpVersion}` : ''
  if (request.continuation.length === 0) {
    return replaceLine(file, request.requestLine, `${parts.indent}${method}${url}${version}`)
  }
  const indent = /^\s*/.exec(bare(file.lines[request.continuation[0]]))?.[0] || '    '
  const split = splitUrl(url)
  const lines = [`${parts.indent}${method}${split.base}${version}`]
  split.params.forEach((param, i) => {
    const pair = param.hasValue || param.value !== '' ? `${param.key}=${param.value}` : param.key
    lines.push(`${indent}${i === 0 ? '?' : '&'}${pair}`)
  })
  if (split.fragment) {
    if (lines.length > 1) lines[lines.length - 1] += split.fragment
    else lines[0] = `${parts.indent}${method}${split.base}${split.fragment}${version}`
  }
  return splice(file, request.requestLine, request.urlEnd, lines)
}

export function setParams(text: string, index: number, params: QueryParam[]): string {
  const request = parse(text).requests[index]
  if (!request || request.kind !== 'http') return text
  return setUrl(text, index, withParams(request.url, params))
}

// ---- Name ----------------------------------------------------------------------------------

/** `# @name` values are used as `{{name.response...}}`, so they can't hold spaces or dots. */
export function slugName(name: string): string {
  return name.trim().replace(/[^\w-]+/g, '-')
}

/**
 * Renames a request where its name is written: its `# @name` line, else its `### title`, else a
 * new `### title` line for a first request without a separator.
 */
export function setName(text: string, index: number, name: string): string {
  const file = parse(text)
  const request = file.requests[index]
  if (!request) return text
  name = name.trim()
  const block = file.blocks[request.block]
  if (request.nameLine !== null) {
    if (name === '') return splice(file, request.nameLine, request.nameLine + 1, [])
    const line = bare(file.lines[request.nameLine]).replace(/(@name\s+).*$/, `$1${slugName(name)}`)
    return replaceLine(file, request.nameLine, line)
  }
  if (block.separator !== null) {
    const hashes = /^#{3,}/.exec(bare(file.lines[block.separator]))?.[0] ?? '###'
    return replaceLine(file, block.separator, name ? `${hashes} ${name}` : hashes)
  }
  if (name === '') return text
  return splice(file, block.start, block.start, [`### ${name}`])
}

// ---- Headers -------------------------------------------------------------------------------

export function setHeader(
  text: string,
  index: number,
  header: number,
  name: string,
  value: string
): string {
  const file = parse(text)
  const request = httpRequest(file, index)
  const target = request?.headers[header]
  name = name.trim()
  if (!target || !HEADER_NAME.test(name)) return text
  const original = bare(file.lines[target.line])
  const prefix = target.enabled
    ? (/^\s*/.exec(original)?.[0] ?? '')
    : (/^\s*(?:#|\/\/)[ \t]?/.exec(original)?.[0] ?? '# ')
  return replaceLine(file, target.line, `${prefix}${name}: ${value.trim()}`)
}

/** Comments a header out (`# Name: value`) or back in. */
export function toggleHeader(text: string, index: number, header: number, enabled: boolean): string {
  const file = parse(text)
  const target = httpRequest(file, index)?.headers[header]
  if (!target || target.enabled === enabled) return text
  const original = bare(file.lines[target.line])
  const line = enabled
    ? original.replace(/^(\s*)(?:#|\/\/)[ \t]?/, '$1')
    : original.replace(/^(\s*)/, '$1# ')
  return replaceLine(file, target.line, line)
}

export function addHeader(text: string, index: number, name: string, value: string): string {
  const file = parse(text)
  const request = httpRequest(file, index)
  name = name.trim()
  if (!request || !HEADER_NAME.test(name)) return text
  return splice(file, request.headersEnd, request.headersEnd, [`${name}: ${value.trim()}`])
}

export function removeHeader(text: string, index: number, header: number): string {
  const file = parse(text)
  const target = httpRequest(file, index)?.headers[header]
  if (!target) return text
  return splice(file, target.line, target.line + 1, [])
}

/** Sets the first enabled Content-Type header, adds one, or with null removes it. */
export function setContentType(text: string, index: number, value: string | null): string {
  const request = parse(text).requests[index]
  if (!request || request.kind !== 'http') return text
  const existing = request.headers.find(
    (header) => header.enabled && header.name.toLowerCase() === 'content-type'
  )
  if (value === null) return existing ? removeHeader(text, index, existing.index) : text
  if (existing) return setHeader(text, index, existing.index, existing.name, value)
  return addHeader(text, index, 'Content-Type', value)
}

// ---- Body ----------------------------------------------------------------------------------

function bodyLines(body: string): string[] {
  const lines = body.replace(/\r\n?/g, '\n').split('\n')
  while (lines.length > 0 && lines[0].trim() === '') lines.shift()
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
  return lines
}

/** Replaces the body. Leading and trailing blank lines are dropped: the format can't hold them. */
export function setBody(text: string, index: number, body: string): string {
  const file = parse(text)
  const request = httpRequest(file, index)
  if (!request) return text
  const lines = bodyLines(body)
  if (request.bodyEnd > request.bodyStart) {
    if (lines.join('\n') === request.body) return text
    return splice(file, request.bodyStart, request.bodyEnd, lines)
  }
  if (lines.length === 0) return text
  const at = request.headersEnd
  const block = file.blocks[request.block]
  if (at < block.end && isBlankLine(file.lines[at])) {
    const insert = at + 1
    const follows = insert < file.lines.length && !isBlankLine(file.lines[insert])
    return splice(file, insert, insert, follows ? [...lines, ''] : lines)
  }
  const follows = at < file.lines.length
  return splice(file, at, at, follows ? ['', ...lines, ''] : ['', ...lines])
}

// ---- Requests ------------------------------------------------------------------------------

export const NEW_REQUEST = ['### New request', 'GET https://httpbin.org/get']

/** Adds a request after request `after` (or at the end); answers the new request's index. */
export function addRequest(
  text: string,
  after: number | null,
  template: string[] = NEW_REQUEST
): { text: string; index: number } {
  const file = parse(text)
  const anchor = after === null ? undefined : file.requests[after]
  const at = anchor ? file.blocks[anchor.block].end : file.lines.length
  const index = anchor ? anchor.index + 1 : file.requests.length
  const contents = [...template]
  const previous = file.lines[at - 1]
  if (at === file.lines.length && previous !== undefined && !isBlankLine(previous)) {
    contents.unshift('')
  }
  if (at < file.lines.length) contents.push('')
  return { text: splice(file, at, at, contents), index }
}

/** Copies a request right after itself, named `<name>-copy` or `<title> copy`. */
export function duplicateRequest(text: string, index: number): { text: string; index: number } {
  const file = parse(text)
  const request = file.requests[index]
  if (!request) return { text, index }
  const block = file.blocks[request.block]
  const variableLines = new Set(file.variables.map((variable) => variable.line))
  const contents: string[] = []
  for (let i = block.start; i < block.end; i++) {
    if (variableLines.has(i)) continue // file variables are global: one definition is enough
    let line = bare(file.lines[i])
    if (i === request.nameLine && request.name) {
      line = line.replace(/(@name\s+).*$/, `$1${slugName(request.name)}-copy`)
    } else if (i === block.separator && block.title && request.name === null) {
      line = line.replace(/^(#{3,}\s*).*$/, `$1${block.title} copy`)
    }
    contents.push(line)
  }
  if (block.separator === null) contents.unshift('###')
  const previous = file.lines[block.end - 1]
  if (previous !== undefined && !isBlankLine(previous)) contents.unshift('')
  return { text: splice(file, block.end, block.end, contents), index: index + 1 }
}

/** Removes a request's block. File variables defined in it stay, in a block of their own. */
export function deleteRequest(text: string, index: number): string {
  const file = parse(text)
  const request = file.requests[index]
  if (!request) return text
  const block = file.blocks[request.block]
  const kept = file.variables
    .filter((variable) => variable.line >= block.start && variable.line < block.end)
    .map((variable) => bare(file.lines[variable.line]))
  if (kept.length === 0) return splice(file, block.start, block.end, [])
  const replacement = block.separator === null ? [...kept, ''] : ['###', ...kept, '']
  return splice(file, block.start, block.end, replacement)
}

/** Moves request `from` to where request `to` is, shifting the ones between. */
export function moveRequest(text: string, from: number, to: number): string {
  const file = parse(text)
  const source = file.requests[from]
  const target = file.requests[to]
  if (!source || !target || from === to) return text
  const eol = file.eol
  const blocks = file.blocks.map((block, i) => ({
    lines: file.lines.slice(block.start, block.end),
    wasLast: i === file.blocks.length - 1
  }))
  const moving = blocks[source.block]
  const order = blocks.filter((_, i) => i !== source.block)
  const targetAt = order.indexOf(blocks[target.block])
  order.splice(from < to ? targetAt + 1 : targetAt, 0, moving)
  const out: string[] = []
  order.forEach((block, position) => {
    const lines = block.lines.slice()
    if (position > 0 && !/^#{3,}/.test(bare(lines[0] ?? ''))) lines.unshift(`###${eol}`)
    const isLast = position === order.length - 1
    if (!isLast) {
      const lastLine = lines.length - 1
      if (lastLine >= 0 && !/\n$/.test(lines[lastLine])) lines[lastLine] += eol
      if (block.wasLast && lastLine >= 0 && bare(lines[lines.length - 1]).trim() !== '') {
        lines.push(eol)
      }
    }
    out.push(...lines)
  })
  return out.join('')
}

// ---- File variables ------------------------------------------------------------------------

export const VARIABLE_NAME = /^[^\s=@{}]+$/

function variableGap(line: string): string {
  return /^\s*@[^\s=@]+(\s*=\s*)/.exec(line)?.[1] ?? ' = '
}

export function setVariable(text: string, index: number, name: string, value: string): string {
  const file = parse(text)
  const variable = file.variables[index]
  name = name.trim()
  if (!variable || !VARIABLE_NAME.test(name)) return text
  const original = bare(file.lines[variable.line])
  const indent = /^\s*/.exec(original)?.[0] ?? ''
  return replaceLine(file, variable.line, `${indent}@${name}${variableGap(original)}${value.trim()}`)
}

/** Adds `@name = value` after the file's last variable, or at the top of the file. */
export function addVariable(text: string, name: string, value: string): string {
  const file = parse(text)
  name = name.trim()
  if (!VARIABLE_NAME.test(name)) return text
  const last = file.variables[file.variables.length - 1]
  if (last) {
    const original = bare(file.lines[last.line])
    const indent = /^\s*/.exec(original)?.[0] ?? ''
    const line = `${indent}@${name}${variableGap(original)}${value.trim()}`
    return splice(file, last.line + 1, last.line + 1, [line])
  }
  const line = `@${name} = ${value.trim()}`
  const first = file.lines[0]
  return splice(file, 0, 0, first !== undefined && !isBlankLine(first) ? [line, ''] : [line])
}

export function removeVariable(text: string, index: number): string {
  const file = parse(text)
  const variable = file.variables[index]
  if (!variable) return text
  return splice(file, variable.line, variable.line + 1, [])
}

