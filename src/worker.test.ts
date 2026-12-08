// Runs src/worker.ts against a local server: no network beyond 127.0.0.1, except the DNS test,
// which asks the resolver for a name under the reserved .invalid domain.
import http from 'node:http'
import zlib from 'node:zlib'
import type { AddressInfo } from 'node:net'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { SendInput, SendResult } from './protocol'
import * as main from './worker'

type Handler = (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void

async function serve(handler: Handler): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => handler(req, Buffer.concat(chunks).toString('utf8'), res))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
  }
}

function input(overrides: Partial<SendInput>): SendInput {
  return {
    id: 'r1',
    method: 'GET',
    url: 'http://127.0.0.1:1/',
    headers: [],
    body: null,
    timeoutMs: 5000,
    followRedirects: true,
    ...overrides
  }
}

async function worker() {
  return mountWorker(main, { host: mockHost() })
}

test('sends method, headers and body, and answers status, headers, body and timings', async () => {
  const server = await serve((req, body, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('X-Echo', String(req.headers['x-echo']))
    res.statusCode = 201
    res.statusMessage = 'Created'
    res.end(JSON.stringify({ method: req.method, body, ua: req.headers['user-agent'] }))
  })
  const w = await worker()
  try {
    const result = (await w.request(
      'http.send',
      input({
        method: 'POST',
        url: `${server.url}/things`,
        headers: [
          ['X-Echo', 'hi'],
          ['Content-Type', 'application/json']
        ],
        body: '{"a":1}'
      })
    )) as SendResult
    assert.ok(result.ok)
    if (!result.ok) return
    assert.equal(result.status, 201)
    assert.equal(result.statusText, 'Created')
    assert.equal(result.bodyEncoding, 'text')
    assert.deepEqual(JSON.parse(result.body), { method: 'POST', body: '{"a":1}', ua: 'orca-http-client/0.1' })
    assert.ok(result.headers.some(([name, value]) => name === 'X-Echo' && value === 'hi'))
    assert.equal(result.size, Buffer.byteLength(result.body))
    assert.ok(result.timings.total > 0)
    assert.ok(result.timings.firstByte !== undefined)
  } finally {
    await w.deactivate()
    await server.close()
  }
})

test('a GET can carry a body', async () => {
  const server = await serve((req, body, res) => res.end(`${req.method}:${body}`))
  const w = await worker()
  try {
    const result = (await w.request('http.send', input({ url: server.url, body: 'q' }))) as SendResult
    assert.ok(result.ok && result.body === 'GET:q')
  } finally {
    await w.deactivate()
    await server.close()
  }
})

test('follows redirects (303 turns POST into GET), or not with followRedirects false', async () => {
  const server = await serve((req, body, res) => {
    if (req.url === '/start') {
      res.statusCode = 303
      res.setHeader('Location', '/end')
      res.end()
    } else {
      res.end(`${req.method} ${req.url} ${body}`)
    }
  })
  const w = await worker()
  try {
    const followed = (await w.request(
      'http.send',
      input({ method: 'POST', url: `${server.url}/start`, body: 'x' })
    )) as SendResult
    assert.ok(followed.ok)
    if (!followed.ok) return
    assert.equal(followed.body, 'GET /end ')
    assert.equal(followed.redirects.length, 1)
    assert.equal(followed.redirects[0].status, 303)
    assert.ok(followed.url.endsWith('/end'))
    const stopped = (await w.request(
      'http.send',
      input({ url: `${server.url}/start`, followRedirects: false })
    )) as SendResult
    assert.ok(stopped.ok && stopped.status === 303)
  } finally {
    await w.deactivate()
    await server.close()
  }
})

test('decompresses gzip and reports both sizes', async () => {
  const text = 'hello '.repeat(1000)
  const server = await serve((req, body, res) => {
    res.setHeader('Content-Encoding', 'gzip')
    res.setHeader('Content-Type', 'text/plain')
    res.end(zlib.gzipSync(text))
  })
  const w = await worker()
  try {
    const result = (await w.request('http.send', input({ url: server.url }))) as SendResult
    assert.ok(result.ok)
    if (!result.ok) return
    assert.equal(result.body, text)
    assert.equal(result.size, text.length)
    assert.ok(result.encodedSize < result.size)
  } finally {
    await w.deactivate()
    await server.close()
  }
})

test('binary bodies come back as base64', async () => {
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255])
  const server = await serve((req, body, res) => {
    res.setHeader('Content-Type', 'image/png')
    res.end(bytes)
  })
  const w = await worker()
  try {
    const result = (await w.request('http.send', input({ url: server.url }))) as SendResult
    assert.ok(result.ok && result.bodyEncoding === 'base64')
    if (!result.ok) return
    assert.deepEqual([...Buffer.from(result.body, 'base64')], [...bytes])
  } finally {
    await w.deactivate()
    await server.close()
  }
})

test('large bodies are cut to fit the bridge, with the full size reported', async () => {
  const big = 'x'.repeat(2 * 1024 * 1024)
  const server = await serve((req, body, res) => {
    res.setHeader('Content-Type', 'text/plain')
    res.end(big)
  })
  const w = await worker()
  try {
    const result = (await w.request('http.send', input({ url: server.url }))) as SendResult
    assert.ok(result.ok)
    if (!result.ok) return
    assert.equal(result.truncated, true)
    assert.equal(result.size, big.length)
    assert.equal(result.body.length, 512 * 1024)
  } finally {
    await w.deactivate()
    await server.close()
  }
})

test('times out with a clear error', async () => {
  const server = await serve(() => {
    /* never answers */
  })
  const w = await worker()
  try {
    const result = (await w.request('http.send', input({ url: server.url, timeoutMs: 200 }))) as SendResult
    assert.ok(!result.ok)
    if (result.ok) return
    assert.equal(result.kind, 'timeout')
    assert.match(result.title, /0\.2 s/)
  } finally {
    await w.deactivate()
    await server.close()
  }
})

test('http.cancel aborts the request in flight', async () => {
  const server = await serve(() => {
    /* never answers */
  })
  const w = await worker()
  try {
    const pending = w.request('http.send', input({ id: 'slow', url: server.url }))
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.deepEqual(await w.request('http.cancel', { id: 'slow' }), { cancelled: true })
    const result = (await pending) as SendResult
    assert.ok(!result.ok && result.kind === 'cancelled')
    assert.deepEqual(await w.request('http.cancel', { id: 'slow' }), { cancelled: false })
  } finally {
    await w.deactivate()
    await server.close()
  }
})

test('connection refused, DNS failure and bad URLs say what happened', async () => {
  const closed = await serve(() => undefined)
  const url = closed.url
  await closed.close()
  const w = await worker()
  try {
    const refused = (await w.request('http.send', input({ url }))) as SendResult
    assert.ok(!refused.ok && refused.kind === 'refused')
    if (!refused.ok) assert.match(refused.title, /Connection refused by 127\.0\.0\.1:\d+/)

    const dns = (await w.request('http.send', input({ url: 'http://no-such-host.invalid/' }))) as SendResult
    assert.ok(!dns.ok && dns.kind === 'dns')
    if (!dns.ok) assert.equal(dns.title, "Couldn't resolve host no-such-host.invalid")

    const bad = (await w.request('http.send', input({ url: 'not a url' }))) as SendResult
    assert.ok(!bad.ok && bad.kind === 'invalid_url')

    const ftp = (await w.request('http.send', input({ url: 'ftp://x.test/' }))) as SendResult
    assert.ok(!ftp.ok && ftp.kind === 'invalid_url')

    const header = (await w.request(
      'http.send',
      input({ url: 'http://127.0.0.1:1/', headers: [['X-Bad', 'a\nb']] })
    )) as SendResult
    assert.ok(!header.ok && header.kind === 'invalid_request')
  } finally {
    await w.deactivate()
  }
})
