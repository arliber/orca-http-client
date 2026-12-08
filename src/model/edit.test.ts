import { assert, test } from 'orca/testing'
import {
  addHeader,
  addRequest,
  addVariable,
  deleteRequest,
  duplicateRequest,
  moveRequest,
  removeHeader,
  removeVariable,
  setBody,
  setContentType,
  setHeader,
  setMethod,
  setName,
  setParams,
  setUrl,
  setVariable,
  toggleHeader
} from './edit'
import { blockTexts } from './merge'
import { parse } from './parse'
import { FIXTURES, fixture } from './fixtures/load'

/** Lines that differ between two texts, as [index, before, after]. */
function lineDiff(before: string, after: string): [number, string, string][] {
  const a = before.split('\n')
  const b = after.split('\n')
  const out: [number, string, string][] = []
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) out.push([i, a[i], b[i]])
  }
  return out
}

/** Every block but `changed` (by index in both) is byte-identical. */
function onlyBlockChanged(before: string, after: string, changed: number) {
  const a = blockTexts(before)
  const b = blockTexts(after)
  assert.equal(a.length, b.length)
  a.forEach((block, i) => {
    if (i !== changed) assert.equal(b[i], block, `block ${i} changed`)
  })
}

const JB = () => fixture('jetbrains.http')
const RC = () => fixture('rest-client.http')

test('no-op edits give back the exact text for every fixture', () => {
  for (const name of FIXTURES) {
    const text = fixture(name)
    const file = parse(text)
    file.requests.forEach((r) => {
      if (r.kind !== 'http') return
      assert.equal(setUrl(text, r.index, r.url), text, `${name} url ${r.index}`)
      assert.equal(setMethod(text, r.index, r.method), text, `${name} method ${r.index}`)
      assert.equal(setBody(text, r.index, r.body), text, `${name} body ${r.index}`)
      r.headers.forEach((h) => {
        assert.equal(setHeader(text, r.index, h.index, h.name, h.value), text, `${name} header`)
        assert.equal(toggleHeader(text, r.index, h.index, h.enabled), text, `${name} toggle`)
      })
    })
    file.variables.forEach((v) => {
      assert.equal(setVariable(text, v.index, v.name, v.value), text, `${name} var ${v.name}`)
    })
  }
})

test('setUrl changes only the request line, keeping method, version and indent', () => {
  const text = RC()
  const next = setUrl(text, 1, 'https://example.com/comments/2')
  const r = parse(next).requests[1]
  assert.equal(r.url, 'https://example.com/comments/2')
  assert.equal(r.httpVersion, 'HTTP/1.1')
  const diff = lineDiff(text, next)
  assert.equal(diff.length, 1)
  assert.equal(diff[0][2], 'GET https://example.com/comments/2 HTTP/1.1')
  onlyBlockChanged(text, next, r.block)
})

test('setUrl keeps a method-less request line method-less', () => {
  const text = RC()
  const next = setUrl(text, 0, 'https://example.com/comments/9')
  const diff = lineDiff(text, next)
  assert.deepEqual(
    diff.map((d) => d[2]),
    ['https://example.com/comments/9']
  )
})

test('setUrl keeps a query spread over continuation lines spread', () => {
  const text = RC()
  const next = setUrl(text, 2, 'https://example.com/comments?page=3&pageSize=10&sort=new')
  assert.ok(
    next.includes('GET https://example.com/comments\n    ?page=3\n    &pageSize=10\n    &sort=new\n'),
    next
  )
  assert.equal(parse(next).requests[2].url, 'https://example.com/comments?page=3&pageSize=10&sort=new')
  onlyBlockChanged(text, next, parse(text).requests[2].block)
})

test('setParams rewrites the query from the table', () => {
  const text = 'GET https://x.test/a?b=1&flag#frag\n'
  const next = setParams(text, 0, [
    { key: 'b', value: '2', hasValue: true },
    { key: 'flag', value: '', hasValue: false },
    { key: 'q', value: '{{term}}', hasValue: true }
  ])
  assert.equal(next, 'GET https://x.test/a?b=2&flag&q={{term}}#frag\n')
  assert.equal(setParams(next, 0, []), 'GET https://x.test/a#frag\n')
})

test('an empty URL is refused, since the line would stop being a request', () => {
  const text = 'GET https://x.test\n'
  assert.equal(setUrl(text, 0, '   '), text)
})

test('setMethod writes an explicit method and keeps the rest of the line', () => {
  const text = RC()
  const next = setMethod(text, 0, 'delete')
  assert.deepEqual(
    lineDiff(text, next).map((d) => d[2]),
    ['DELETE https://example.com/comments/1']
  )
  const versioned = setMethod(text, 1, 'PUT')
  assert.deepEqual(
    lineDiff(text, versioned).map((d) => d[2]),
    ['PUT https://example.com/comments/1 HTTP/1.1']
  )
})

test('setName edits # @name, then ### title, then adds a title', () => {
  const rc = RC()
  const named = setName(rc, 5, 'sign in')
  assert.deepEqual(
    lineDiff(rc, named).map((d) => d[2]),
    ['# @name sign-in']
  )
  const jb = JB()
  const titled = setName(jb, 0, 'My IP')
  assert.deepEqual(
    lineDiff(jb, titled).map((d) => d[2]),
    ['### My IP']
  )
  const bare = 'GET https://x.test\n'
  assert.equal(setName(bare, 0, 'First'), '### First\nGET https://x.test\n')
  assert.equal(parse(setName(bare, 0, 'First')).requests[0].title, 'First')
  // Clearing a @name removes its line.
  assert.ok(!setName(rc, 5, '').includes('# @name login'))
})

test('headers: edit, toggle, add and remove touch one line each', () => {
  const text = RC()
  const r = 6 // createComment: Authorization, # X-Debug, Content-Type
  const edited = setHeader(text, r, 0, 'Authorization', 'Bearer {{token}}')
  assert.deepEqual(
    lineDiff(text, edited).map((d) => d[2]),
    ['Authorization: Bearer {{token}}']
  )
  const enabled = toggleHeader(text, r, 1, true)
  assert.deepEqual(
    lineDiff(text, enabled).map((d) => d[2]),
    ['X-Debug: 1']
  )
  const disabled = toggleHeader(enabled, r, 1, false)
  assert.equal(disabled, text)
  const disabledEdit = setHeader(text, r, 1, 'X-Debug', '2')
  assert.deepEqual(
    lineDiff(text, disabledEdit).map((d) => d[2]),
    ['# X-Debug: 2']
  )
  const added = addHeader(text, r, 'Accept', 'application/xml')
  const headers = parse(added).requests[r].headers
  assert.deepEqual(
    headers.map((h) => h.name),
    ['Authorization', 'X-Debug', 'Content-Type', 'Accept']
  )
  onlyBlockChanged(text, added, parse(text).requests[r].block)
  assert.equal(removeHeader(added, r, 3), text)
  // Invalid names are refused.
  assert.equal(setHeader(text, r, 0, 'Bad Name', 'x'), text)
  assert.equal(addHeader(text, r, '', 'x'), text)
})

test('setContentType updates, adds or removes the header', () => {
  const text = 'POST https://x.test\nContent-Type: text/plain\n\nhi\n'
  assert.equal(
    setContentType(text, 0, 'application/json'),
    'POST https://x.test\nContent-Type: application/json\n\nhi\n'
  )
  assert.equal(setContentType(text, 0, null), 'POST https://x.test\n\nhi\n')
  assert.equal(
    setContentType('POST https://x.test\n', 0, 'application/json'),
    'POST https://x.test\nContent-Type: application/json\n'
  )
})

test('setBody replaces, adds and clears the body', () => {
  const text = JB()
  const r = 5
  const next = setBody(text, r, '{\n  "id": 1\n}')
  assert.equal(parse(next).requests[r].body, '{\n  "id": 1\n}')
  onlyBlockChanged(text, next, parse(text).requests[r].block)

  // A request without a body, followed by another block.
  const get = 'GET https://x.test\nAccept: */*\n\n### b\nGET https://y.test\n'
  const withBody = setBody(get, 0, 'hello')
  assert.equal(withBody, 'GET https://x.test\nAccept: */*\n\nhello\n\n### b\nGET https://y.test\n')
  assert.equal(parse(withBody).requests[0].body, 'hello')
  assert.equal(parse(withBody).requests[1].url, 'https://y.test')

  // No blank line after the headers, last in the file.
  assert.equal(setBody('POST https://x.test\n', 0, 'a\nb'), 'POST https://x.test\n\na\nb\n')

  // Blank lines at either end can't be held by the format, so they're dropped.
  assert.equal(setBody('POST https://x.test\n\nabc\n', 0, 'abc\n\n'), 'POST https://x.test\n\nabc\n')

  // Clearing removes the body lines.
  assert.equal(setBody('POST https://x.test\n\nabc\n', 0, ''), 'POST https://x.test\n\n')

  // A body keeps a response handler after it.
  const handled = 'POST https://x.test\n\n> {% client.log(1) %}\n'
  const handledBody = setBody(handled, 0, '{}')
  assert.equal(handledBody, 'POST https://x.test\n\n{}\n\n> {% client.log(1) %}\n')
  assert.equal(parse(handledBody).requests[0].hasHandler, true)
})

test('addRequest appends a block, or inserts one after a request', () => {
  const text = JB()
  const before = blockTexts(text)
  const end = addRequest(text, null)
  assert.equal(end.index, 12)
  assert.equal(parse(end.text).requests[12].title, 'New request')
  assert.deepEqual(blockTexts(end.text).slice(0, before.length - 1), before.slice(0, -1))
  const mid = addRequest(text, 0)
  assert.equal(mid.index, 1)
  const file = parse(mid.text)
  assert.equal(file.requests[1].title, 'New request')
  assert.equal(file.requests[2].title, 'GET request with parameter')
  // Every original block is still there, unchanged.
  const after = blockTexts(mid.text)
  assert.equal(after.length, before.length + 1)
  assert.deepEqual([after[0], ...after.slice(2)], before)
  // In an empty file.
  assert.equal(addRequest('', null).text, '### New request\nGET https://httpbin.org/get\n')
})

test('duplicateRequest copies a block right after itself, without its variables', () => {
  const text = RC()
  const { text: next, index } = duplicateRequest(text, 6)
  const file = parse(next)
  assert.equal(index, 7)
  assert.equal(file.requests[7].name, 'createComment-copy')
  assert.equal(file.requests[7].url, file.requests[6].url)
  assert.equal(file.requests[7].body, file.requests[6].body)
  assert.equal(file.variables.filter((v) => v.name === 'authToken').length, 1)
  const titled = duplicateRequest(JB(), 0).text
  assert.equal(parse(titled).requests[1].title, 'GET request with a header copy')
  // A first request without a separator gets one in its copy.
  const first = duplicateRequest('GET https://x.test\n', 0).text
  assert.equal(first, 'GET https://x.test\n\n###\nGET https://x.test\n')
  assert.equal(parse(first).requests.length, 2)
})

test('deleteRequest removes its block but keeps file variables defined in it', () => {
  const text = RC()
  const next = deleteRequest(text, 3) // has @name = hello
  const file = parse(next)
  assert.equal(file.requests.length, 10)
  assert.ok(file.variables.some((v) => v.name === 'name' && v.value === 'hello'))
  assert.ok(!next.includes('GET https://{{host}}/authors/{{name}}'))
  const plain = deleteRequest(JB(), 0)
  assert.equal(parse(plain).requests[0].title, 'GET request with parameter')
  assert.ok(JB().endsWith(plain))
})

test('moveRequest reorders blocks without touching their text', () => {
  const text = JB()
  const down = moveRequest(text, 0, 2)
  assert.deepEqual(
    parse(down)
      .requests.slice(0, 3)
      .map((r) => r.title),
    ['GET request with parameter', 'GET request with environment variables', 'GET request with a header']
  )
  assert.deepEqual([...blockTexts(down)].sort(), [...blockTexts(text)].sort())
  assert.equal(moveRequest(down, 2, 0), text)
  // Moving the separator-less first request gives it a separator; the last one gets a line end.
  const tiny = fixture('no-final-newline.http')
  const swapped = moveRequest(tiny, 1, 0)
  assert.equal(swapped, '###\nGET https://example.com/b\n\n###\nGET https://example.com/a\nX-One: 1\n\n')
  assert.deepEqual(
    parse(swapped).requests.map((r) => r.url),
    ['https://example.com/b', 'https://example.com/a']
  )
})

test('variables: edit in place, add after the last, remove', () => {
  const text = RC()
  const edited = setVariable(text, 1, 'port', '9090')
  assert.deepEqual(
    lineDiff(text, edited).map((d) => d[2]),
    ['@port = 9090']
  )
  const added = addVariable(text, 'token', 'abc')
  const vars = parse(added).variables
  assert.equal(vars[vars.length - 1].name, 'token')
  assert.equal(removeVariable(added, vars.length - 1), text)
  // A file without variables gets them at the top, apart from the first request.
  assert.equal(addVariable('GET https://x.test\n', 'a', '1'), '@a = 1\n\nGET https://x.test\n')
  assert.equal(parse(addVariable('GET https://x.test\n', 'a', '1')).requests[0].url, 'https://x.test')
  // The spacing around = follows the file's style.
  assert.equal(addVariable('@a=1\n', 'b', '2'), '@a=1\n@b=2\n')
  assert.equal(setVariable(text, 0, 'bad name', 'x'), text)
})

test('CRLF stays CRLF through edits', () => {
  const text = fixture('crlf.http')
  const next = addHeader(setUrl(text, 0, '{{base}}/anything'), 0, 'X-A', '1')
  assert.ok(!/[^\r]\n/.test(next), JSON.stringify(next))
  assert.equal(parse(next).requests[0].url, '{{base}}/anything')
  const added = addRequest(text, null).text
  assert.ok(!/[^\r]\n/.test(added))
})

test('a file without a final newline keeps that through edits at its end', () => {
  const text = fixture('no-final-newline.http')
  const url = setUrl(text, 1, 'https://example.com/c')
  assert.equal(url, 'GET https://example.com/a\nX-One: 1\n\n###\nGET https://example.com/c')
  const header = addHeader(text, 1, 'X-Two', '2')
  assert.equal(header, 'GET https://example.com/a\nX-One: 1\n\n###\nGET https://example.com/b\nX-Two: 2')
  const body = setBody(text, 1, 'x')
  assert.equal(body, 'GET https://example.com/a\nX-One: 1\n\n###\nGET https://example.com/b\n\nx')
})
