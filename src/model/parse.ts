// Parses .http/.rest text (REST Client and JetBrains HTTP Client syntax) into requests that point
// at their lines. The text stays the source of truth: every edit in edit.ts splices lines of it,
// so whatever the parser doesn't understand (comments, `< ./file` bodies, `> {% %}` handlers,
// metadata) is kept byte for byte. Pure: runs in the editor frame and in Node tests.

/** Lines with their own end-of-line kept, so joining them gives the text back exactly. */
export function splitLines(text: string): string[] {
  const lines: string[] = []
  let at = 0
  while (at < text.length) {
    const next = text.indexOf('\n', at)
    if (next === -1) {
      lines.push(text.slice(at))
      break
    }
    lines.push(text.slice(at, next + 1))
    at = next + 1
  }
  return lines
}

/** A line without its end-of-line. */
export function bare(line: string): string {
  if (line.endsWith('\r\n')) return line.slice(0, -2)
  if (line.endsWith('\n')) return line.slice(0, -1)
  return line
}

/** The end-of-line most lines use; `\n` for a file without any. */
export function dominantEol(lines: readonly string[]): '\n' | '\r\n' {
  let crlf = 0
  let lf = 0
  for (const line of lines) {
    if (line.endsWith('\r\n')) crlf++
    else if (line.endsWith('\n')) lf++
  }
  return crlf > lf ? '\r\n' : '\n'
}

export const KNOWN_METHODS = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
  'CONNECT',
  'TRACE',
  'LOCK',
  'UNLOCK',
  'PROPFIND',
  'PROPPATCH',
  'COPY',
  'MOVE',
  'MKCOL',
  'MKCALENDAR',
  'ACL',
  'SEARCH',
  // JetBrains keywords; parsed so their blocks keep their shape, but not sent.
  'GRAPHQL',
  'WEBSOCKET'
]
const METHOD_SET = new Set(KNOWN_METHODS)

/** `###` (three or more) starts a request block; the rest of the line is its title. */
export const SEPARATOR = /^#{3,}(.*)$/
const COMMENT = /^\s*(#|\/\/)/
/** `# @name value`, `// @no-redirect`: request metadata before the request line. */
const METADATA = /^\s*(?:#+|\/{2,})\s*@([\w.-]+)(?:\s+(.*?))?\s*$/
/** `@name = value`: a file variable. */
export const VARIABLE = /^(\s*)@([^\s=@]+)\s*=\s*(.*?)\s*$/
/** RFC 9110 token characters, but not `#` first (a comment). */
export const HEADER_NAME = /^[A-Za-z0-9!$%&'*+.^_`|~-][A-Za-z0-9!#$%&'*+.^_`|~-]*$/
const HEADER = /^(\s*)([A-Za-z0-9!$%&'*+.^_`|~-][A-Za-z0-9!#$%&'*+.^_`|~-]*)\s*:[ \t]*(.*?)\s*$/
/** A header commented out: `# Name: value` or `// Name: value`. */
const DISABLED_HEADER =
  /^(\s*(?:#|\/\/)[ \t]?)([A-Za-z0-9!$%&'*+.^_`|~-][A-Za-z0-9!#$%&'*+.^_`|~-]*)\s*:[ \t]*(.*?)\s*$/
/** Lines after the request line that continue its query: `    ?page=2`, `    &size=10`. */
const QUERY_CONTINUATION = /^\s*[?&]/
const REQUEST_LINE = /^(\s*)(?:([A-Za-z]+)(\s+))?(\S.*?)(?:(\s+)(HTTP\/[\d.]+))?\s*$/
/** JetBrains response handlers (`> {% %}`, `> script.js`), output redirects (`>> file`) and
 *  response references (`<> file`) end a request's body. */
const TAIL_START = /^(?:>\s*\{%|>{1,2}!?\s+\S|<>\s+\S)/

export type Variable = {
  /** Ordinal among the file's variables. */
  index: number
  name: string
  value: string
  line: number
}

export type Metadata = { key: string; value: string; line: number }

export type Header = {
  /** Ordinal among the request's headers, enabled or not. */
  index: number
  name: string
  value: string
  enabled: boolean
  line: number
}

export type Request = {
  /** Ordinal among the file's requests. */
  index: number
  /** Index into `HttpFile.blocks`. */
  block: number
  kind: 'http' | 'curl'
  /** `# @name` value, or null. */
  name: string | null
  nameLine: number | null
  /** Text after `###` on the block's separator line, trimmed; '' when none. */
  title: string
  metadata: Metadata[]
  method: string
  /** False for a request line without a method (REST Client then sends GET). */
  methodExplicit: boolean
  /** The URL with query continuation lines joined on, as written (variables unresolved). */
  url: string
  httpVersion: string | null
  requestLine: number
  /** Line after the request line and its query continuation lines. */
  urlEnd: number
  /** Query continuation lines (`?a=1`, `&b=2` under the request line). */
  continuation: number[]
  headers: Header[]
  /** Where a new header goes: the line after the header section. */
  headersEnd: number
  /** The body exactly as written, lines joined with `\n`; '' when none. */
  body: string
  /** First and past-last body line; equal when there is no body. */
  bodyStart: number
  bodyEnd: number
  /** Body lines that send a file (`< ./data.json`), which the editor can't read. */
  hasFileBody: boolean
  /** Response handlers or references after the body (`> {% %}`, `<> ...`). */
  hasHandler: boolean
}

export type Block = {
  start: number
  end: number
  /** The `###` line, or null for a first block without one. */
  separator: number | null
  title: string
  request: Request | null
}

export type HttpFile = {
  text: string
  lines: string[]
  eol: '\n' | '\r\n'
  blocks: Block[]
  requests: Request[]
  variables: Variable[]
}

function isBlank(line: string): boolean {
  return bare(line).trim() === ''
}

export function isComment(line: string): boolean {
  return COMMENT.test(bare(line))
}

/** Index of the first line of each block. */
function blockStarts(lines: readonly string[]): number[] {
  const starts = [0]
  for (let i = 0; i < lines.length; i++) {
    if (i > 0 && SEPARATOR.test(bare(lines[i]))) starts.push(i)
  }
  return starts
}

export function parse(text: string): HttpFile {
  const lines = splitLines(text)
  const file: HttpFile = {
    text,
    lines,
    eol: dominantEol(lines),
    blocks: [],
    requests: [],
    variables: []
  }
  if (lines.length === 0) return file
  const starts = blockStarts(lines)
  for (let b = 0; b < starts.length; b++) {
    const start = starts[b]
    const end = b + 1 < starts.length ? starts[b + 1] : lines.length
    const separatorMatch = SEPARATOR.exec(bare(lines[start]))
    const block: Block = {
      start,
      end,
      separator: separatorMatch ? start : null,
      title: separatorMatch ? separatorMatch[1].trim() : '',
      request: null
    }
    file.blocks.push(block)
    block.request = parseBlock(file, block, file.blocks.length - 1)
    if (block.request) file.requests.push(block.request)
  }
  return file
}

function parseBlock(file: HttpFile, block: Block, blockIndex: number): Request | null {
  const { lines } = file
  const metadata: Metadata[] = []
  let name: string | null = null
  let nameLine: number | null = null
  let i = block.separator === null ? block.start : block.start + 1
  // The leading section: blank lines, comments, metadata and file variables.
  for (; i < block.end; i++) {
    const line = bare(lines[i])
    if (line.trim() === '') continue
    const variable = VARIABLE.exec(line)
    if (variable) {
      file.variables.push({
        index: file.variables.length,
        name: variable[2],
        value: variable[3],
        line: i
      })
      continue
    }
    const meta = METADATA.exec(line)
    if (meta) {
      metadata.push({ key: meta[1], value: meta[2] ?? '', line: i })
      if (meta[1] === 'name' && meta[2]) {
        name = meta[2]
        nameLine = i
      }
      continue
    }
    if (COMMENT.test(line)) continue
    break
  }
  if (i >= block.end) return null
  const requestLine = i
  const index = file.requests.length
  const first = bare(lines[requestLine])
  const base = {
    index,
    block: blockIndex,
    name,
    nameLine,
    title: block.title,
    metadata,
    requestLine,
    continuation: [] as number[],
    headers: [] as Header[],
    body: '',
    hasFileBody: false,
    hasHandler: false
  }
  if (/^\s*curl\s/i.test(first)) {
    // A cURL command (REST Client): shown, sent as-is is out of scope; kept untouched.
    let last = requestLine + 1
    while (last < block.end && !isBlank(lines[last])) last++
    return {
      ...base,
      kind: 'curl',
      method: 'CURL',
      methodExplicit: true,
      url: first.trim(),
      httpVersion: null,
      urlEnd: last,
      headersEnd: last,
      bodyStart: last,
      bodyEnd: last
    }
  }
  const parts = parseRequestLine(first)
  let url = parts.url
  i = requestLine + 1
  const continuation: number[] = []
  for (; i < block.end && QUERY_CONTINUATION.test(bare(lines[i])); i++) {
    continuation.push(i)
    url += bare(lines[i]).trim()
  }
  const urlEnd = i
  // Headers run to the first blank line. Commented-out headers count, disabled.
  const headers: Header[] = []
  for (; i < block.end; i++) {
    const line = bare(lines[i])
    if (line.trim() === '' || TAIL_START.test(line)) break
    const header = HEADER.exec(line)
    if (header && !COMMENT.test(line)) {
      headers.push({ index: headers.length, name: header[2], value: header[3], enabled: true, line: i })
      continue
    }
    const disabled = DISABLED_HEADER.exec(line)
    if (disabled && !METADATA.test(line) && !SEPARATOR.test(line)) {
      headers.push({
        index: headers.length,
        name: disabled[2],
        value: disabled[3],
        enabled: false,
        line: i
      })
    }
    // Anything else in the header section (a comment) is kept as it is.
  }
  const headersEnd = i
  // The body: from the first non-blank line after the headers to the last line that isn't
  // blank, a trailing comment, or part of a response handler.
  let tail = block.end
  for (let j = headersEnd; j < block.end; j++) {
    if (TAIL_START.test(bare(lines[j]))) {
      tail = j
      break
    }
  }
  let bodyStart = headersEnd
  while (bodyStart < tail && isBlank(lines[bodyStart])) bodyStart++
  let bodyEnd = tail
  while (bodyEnd > bodyStart && (isBlank(lines[bodyEnd - 1]) || isComment(lines[bodyEnd - 1]))) {
    bodyEnd--
  }
  const bodyLines = lines.slice(bodyStart, bodyEnd).map(bare)
  return {
    ...base,
    kind: 'http',
    method: parts.method,
    methodExplicit: parts.methodExplicit,
    url,
    httpVersion: parts.httpVersion,
    continuation,
    urlEnd,
    headers,
    headersEnd,
    body: bodyLines.join('\n'),
    bodyStart,
    bodyEnd,
    hasFileBody: bodyLines.some((line) => /^<\s+\S/.test(line)),
    hasHandler: tail < block.end
  }
}

export type RequestLineParts = {
  indent: string
  method: string
  methodExplicit: boolean
  /** Whitespace between method and URL as written. */
  gap: string
  url: string
  versionGap: string
  httpVersion: string | null
}

export function parseRequestLine(line: string): RequestLineParts {
  const match = REQUEST_LINE.exec(line)
  if (!match) {
    return {
      indent: '',
      method: 'GET',
      methodExplicit: false,
      gap: ' ',
      url: line.trim(),
      versionGap: ' ',
      httpVersion: null
    }
  }
  const [, indent, maybeMethod, gap, rest, versionGap, version] = match
  if (maybeMethod && METHOD_SET.has(maybeMethod.toUpperCase())) {
    return {
      indent,
      method: maybeMethod.toUpperCase(),
      methodExplicit: true,
      gap,
      url: rest,
      versionGap: versionGap ?? ' ',
      httpVersion: version ?? null
    }
  }
  // No method: the whole thing (first word included) is the URL, and REST Client sends GET.
  const url = maybeMethod ? `${maybeMethod}${gap}${rest}` : rest
  return {
    indent,
    method: 'GET',
    methodExplicit: false,
    gap: ' ',
    url,
    versionGap: versionGap ?? ' ',
    httpVersion: version ?? null
  }
}

/** What the request list shows: its `@name`, its `###` title, or the URL. */
export function displayName(request: Request): string {
  return request.name ?? (request.title || request.url)
}

/** A request's metadata value, e.g. `metadataValue(r, 'timeout')`. */
export function metadataValue(request: Request, key: string): string | undefined {
  return request.metadata.find((entry) => entry.key === key)?.value
}

export function hasMetadata(request: Request, key: string): boolean {
  return request.metadata.some((entry) => entry.key === key)
}
