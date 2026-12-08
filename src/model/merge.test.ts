import { assert, test } from 'orca/testing'
import { setBody, setUrl } from './edit'
import { fixture } from './fixtures/load'
import { mergeHttp } from './merge'
import { parse } from './parse'

const base = fixture('jetbrains.http')

test('either side alone wins', () => {
  const changed = setUrl(base, 0, 'https://httpbin.org/uuid')
  assert.equal(mergeHttp(base, changed, base), changed)
  assert.equal(mergeHttp(base, base, changed), changed)
  assert.equal(mergeHttp(base, changed, changed), changed)
})

test('edits to different requests both land', () => {
  const outside = setUrl(base, 0, 'https://httpbin.org/uuid')
  const mine = setBody(base, 5, '{"id": 1}')
  const merged = mergeHttp(base, outside, mine)
  const file = parse(merged)
  assert.equal(file.requests[0].url, 'https://httpbin.org/uuid')
  assert.equal(file.requests[5].body, '{"id": 1}')
  assert.equal(file.requests.length, parse(base).requests.length)
})

test('an outside request added at the end and my edit above both land', () => {
  const outside = `${base}\n### Added by an agent\nGET https://httpbin.org/headers\n`
  const mine = setUrl(base, 1, 'https://httpbin.org/get?show_env=2')
  const file = parse(mergeHttp(base, outside, mine))
  assert.equal(file.requests[1].url, 'https://httpbin.org/get?show_env=2')
  assert.equal(file.requests[file.requests.length - 1].title, 'Added by an agent')
})

test('both sides changing the same request keeps both versions, outside first', () => {
  const outside = setUrl(base, 0, 'https://httpbin.org/outside')
  const mine = setUrl(base, 0, 'https://httpbin.org/mine')
  const file = parse(mergeHttp(base, outside, mine))
  assert.equal(file.requests[0].url, 'https://httpbin.org/outside')
  assert.equal(file.requests[1].url, 'https://httpbin.org/mine')
  assert.equal(file.requests.length, parse(base).requests.length + 1)
})

test('a request deleted outside and one edited here', () => {
  const lines = base.split('### GET request with parameter')
  const outside = lines[0] + '### GET request with parameter' + lines[1].replace(/### GET request with environment variables[\s\S]*?(?=### GET request with disabled)/, '')
  const mine = setUrl(base, 0, 'https://httpbin.org/mine')
  const file = parse(mergeHttp(base, outside, mine))
  assert.equal(file.requests[0].url, 'https://httpbin.org/mine')
  assert.ok(!file.requests.some((r) => r.title === 'GET request with environment variables'))
})
