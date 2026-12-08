import { assert, test } from 'orca/testing'
import { FIXTURES, fixture } from './fixtures/load'
import { displayName, metadataValue, parse } from './parse'

test('lines join back to the exact text for every fixture', () => {
  for (const name of FIXTURES) {
    const text = fixture(name)
    const file = parse(text)
    assert.equal(file.lines.join(''), text, name)
    const blocks = file.blocks.map((block) => file.lines.slice(block.start, block.end).join(''))
    assert.equal(blocks.join(''), text, `${name} blocks`)
  }
})

test('an empty file has no requests', () => {
  const file = parse('')
  assert.deepEqual(file.requests, [])
  assert.deepEqual(file.blocks, [])
})

test('REST Client samples', () => {
  const file = parse(fixture('rest-client.http'))
  const r = file.requests
  assert.equal(r.length, 11)

  // Header block of variables: no request.
  assert.equal(file.blocks[0].request, null)
  assert.deepEqual(
    file.variables.slice(0, 3).map((v) => [v.name, v.value]),
    [
      ['hostname', 'api.example.com'],
      ['port', '8080'],
      ['host', '{{hostname}}:{{port}}']
    ]
  )

  // A request line with only a URL is a GET.
  assert.equal(r[0].method, 'GET')
  assert.equal(r[0].methodExplicit, false)
  assert.equal(r[0].url, 'https://example.com/comments/1')

  // HTTP/1.1 on the request line.
  assert.equal(r[1].httpVersion, 'HTTP/1.1')
  assert.equal(r[1].url, 'https://example.com/comments/1')

  // Query continuation lines join onto the URL.
  assert.equal(r[2].url, 'https://example.com/comments?page=2&pageSize=10')
  assert.equal(r[2].continuation.length, 2)

  // A variable in the request's own block is a file variable, not part of the request.
  assert.equal(r[3].url, 'https://{{host}}/authors/{{name}}')
  assert.ok(file.variables.some((v) => v.name === 'name' && v.value === 'hello'))

  // JSON body, header with a variable.
  assert.equal(r[4].method, 'PATCH')
  assert.deepEqual(
    r[4].headers.map((h) => [h.name, h.value, h.enabled]),
    [['Content-Type', '{{contentType}}', true]]
  )
  assert.ok(r[4].body.startsWith('{\n    "content": "foo bar",'))
  assert.ok(r[4].body.endsWith('}'))

  // @name, and a form body spread over lines.
  assert.equal(r[5].name, 'login')
  assert.equal(displayName(r[5]), 'login')
  assert.equal(r[5].body, 'name=foo\n&password=bar')

  // Metadata, a commented-out header, an XML body.
  assert.equal(r[6].name, 'createComment')
  assert.equal(metadataValue(r[6], 'no-redirect'), '')
  assert.deepEqual(
    r[6].headers.map((h) => [h.name, h.enabled]),
    [
      ['Authorization', true],
      ['X-Debug', false],
      ['Content-Type', true]
    ]
  )
  assert.ok(r[6].body.startsWith('<request>'))

  // A body read from a file.
  assert.equal(r[7].hasFileBody, true)
  assert.equal(r[7].body, '< C:\\Users\\Default\\Desktop\\demo.xml')

  // Prompt metadata.
  assert.deepEqual(
    r[8].metadata.map((m) => m.key),
    ['prompt', 'prompt']
  )

  // GraphQL: query and variables in one body, blank line kept inside it.
  assert.ok(r[9].body.includes('}\n\n{'))

  // cURL is recognised and left alone.
  assert.equal(r[10].kind, 'curl')
})

test('JetBrains samples', () => {
  const file = parse(fixture('jetbrains.http'))
  const r = file.requests
  assert.equal(r.length, 12)
  assert.equal(r[0].title, 'GET request with a header')
  assert.equal(displayName(r[0]), 'GET request with a header')
  assert.equal(metadataValue(r[3], 'no-redirect'), '')
  assert.equal(r[4].url, 'http://httpbin.org/anything?id={{$uuid}}&ts={{$timestamp}}')
  // The empty `###` block before "Send POST" is not a request.
  assert.equal(r[5].title, 'Send POST request with json body')
  assert.equal(r[5].body, '{\n  "id": 999,\n  "value": "content"\n}')
  // Multipart body with a file part.
  assert.equal(r[6].hasFileBody, true)
  assert.ok(r[6].body.endsWith('--WebAppBoundary--'))
  // Response handlers, output redirects and response references are not body.
  for (const i of [7, 8, 9, 10]) {
    assert.equal(r[i].body, '', r[i].title)
    assert.equal(r[i].hasHandler, true, r[i].title)
  }
  // In-place variable with a dash, timeout metadata.
  assert.ok(file.variables.some((v) => v.name === 'my-host'))
  assert.equal(metadataValue(r[11], 'timeout'), '600')
  assert.equal(metadataValue(r[11], 'connection-timeout'), '2 m')
  assert.equal(r[11].url, 'https://{{my-host}}/delay/1')
  assert.equal(r[11].httpVersion, 'HTTP/1.1')
})

test('CRLF files parse like LF ones', () => {
  const file = parse(fixture('crlf.http'))
  assert.equal(file.eol, '\r\n')
  assert.equal(file.requests.length, 2)
  assert.equal(file.requests[0].headers[0].value, 'application/json')
  assert.equal(file.requests[1].body, '{"a": 1}')
})

test('a trailing comment before the next separator is not body', () => {
  const text = 'GET https://x.test/a\n\n# next one is better\n\n### b\nGET https://x.test/b\n'
  const file = parse(text)
  assert.equal(file.requests[0].body, '')
  assert.equal(file.requests.length, 2)
})

test('a comment in the header section is not a header, a commented header is', () => {
  const text = 'GET https://x.test\n# just a note about things\n// X-Off: 1\nX-On: 2\n'
  const headers = parse(text).requests[0].headers
  assert.deepEqual(
    headers.map((h) => [h.name, h.value, h.enabled]),
    [
      ['X-Off', '1', false],
      ['X-On', '2', true]
    ]
  )
})

test('a method-less request line whose URL has no scheme', () => {
  const request = parse('localhost:8080/api/items\n').requests[0]
  assert.equal(request.method, 'GET')
  assert.equal(request.url, 'localhost:8080/api/items')
})

test('lowercase methods are read as their uppercase form', () => {
  const request = parse('post https://x.test HTTP/2\n').requests[0]
  assert.equal(request.method, 'POST')
  assert.equal(request.httpVersion, 'HTTP/2')
})

test('the examples and the new-file template parse and round-trip', async () => {
  const { readFileSync } = await import('node:fs')
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const cases: [string, number][] = [
    ['../../examples/httpbin.http', 13],
    ['../../examples/syntax-tour.http', 6],
    ['../../templates/new-request.http', 1]
  ]
  for (const [path, count] of cases) {
    const text = read(path)
    const file = parse(text)
    assert.equal(file.lines.join(''), text, path)
    assert.equal(file.requests.length, count, path)
  }
  const tour = parse(read('../../examples/syntax-tour.http'))
  assert.equal(tour.requests[0].methodExplicit, false)
  assert.equal(tour.requests[2].name, 'createItem')
  assert.equal(tour.requests[3].hasHandler, true)
})
