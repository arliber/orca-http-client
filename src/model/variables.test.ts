import { assert, test } from 'orca/testing'
import { fixture } from './fixtures/load'
import { parse } from './parse'
import { absoluteUrl, fileVariables, resolveRequest, substitute } from './variables'

const fixed = {
  now: () => new Date('2026-01-02T03:04:05.678Z'),
  random: () => 0.5,
  uuid: () => '00000000-0000-4000-8000-000000000000'
}

test('file variables resolve, nested ones too', () => {
  const file = parse(fixture('rest-client.http'))
  const vars = fileVariables(file)
  const result = substitute('https://{{host}}/x', vars, fixed)
  assert.equal(result.text, 'https://api.example.com:8080/x')
  assert.deepEqual(result.unresolved, [])
})

test('unknown names, $processEnv and request variables stay as written and are reported', () => {
  const vars = new Map([['a', '1']])
  const result = substitute('{{a}} {{b}} {{$processEnv HOME}} {{login.response.body.token}} {{b}}', vars)
  assert.equal(result.text, '1 {{b}} {{$processEnv HOME}} {{login.response.body.token}} {{b}}')
  assert.deepEqual(result.unresolved, ['b', '$processEnv HOME', 'login.response.body.token'])
})

test('a variable that refers to itself does not loop', () => {
  const vars = new Map([
    ['a', '{{b}}'],
    ['b', '{{a}}']
  ])
  const result = substitute('{{a}}', vars)
  assert.deepEqual(result.unresolved, ['a'])
})

test('built-ins: REST Client and JetBrains spellings', () => {
  const s = (text: string) => substitute(text, new Map(), fixed).text
  assert.equal(s('{{$guid}}'), '00000000-0000-4000-8000-000000000000')
  assert.equal(s('{{$uuid}}'), '00000000-0000-4000-8000-000000000000')
  assert.equal(s('{{$random.uuid}}'), '00000000-0000-4000-8000-000000000000')
  assert.equal(s('{{$timestamp}}'), '1767323045')
  assert.equal(s('{{$timestamp -1 d}}'), String(1767323045 - 86400))
  assert.equal(s('{{$isoTimestamp}}'), '2026-01-02T03:04:05.678Z')
  assert.equal(s('{{$datetime iso8601}}'), '2026-01-02T03:04:05.678Z')
  assert.equal(s('{{$datetime rfc1123}}'), 'Fri, 02 Jan 2026 03:04:05 GMT')
  assert.equal(s('{{$datetime iso8601 1 h}}'), '2026-01-02T04:04:05.678Z')
  assert.equal(s('{{$randomInt 10 20}}'), '15')
  assert.equal(s('{{$random.integer(0, 100)}}'), '50')
  assert.equal(s('{{$random.alphabetic(3)}}').length, 3)
  assert.match(s('{{$random.email}}'), /^[a-z]+@[a-z]+\.com$/)
  // Custom date formats aren't supported yet.
  assert.equal(s('{{$datetime "DD-MM-YYYY"}}'), '{{$datetime "DD-MM-YYYY"}}')
  // A real uuid by default.
  assert.match(substitute('{{$guid}}', new Map()).text, /^[0-9a-f-]{36}$/)
})

test('{{%name}} percent-encodes', () => {
  const result = substitute('q={{%term}}', new Map([['term', 'a b&c']]))
  assert.equal(result.text, 'q=a%20b%26c')
})

test('resolveRequest substitutes URL, enabled headers and body', () => {
  const text = [
    '@host = https://httpbin.org',
    '@id = 7',
    'POST {{host}}/anything/{{id}}',
    'X-Id: {{id}}',
    '# X-Off: {{id}}',
    '',
    '{"id": {{id}}}',
    ''
  ].join('\n')
  const file = parse(text)
  const resolved = resolveRequest(file.requests[0], fileVariables(file), fixed)
  assert.deepEqual(resolved, {
    method: 'POST',
    url: 'https://httpbin.org/anything/7',
    headers: [['X-Id', '7']],
    body: '{"id": 7}',
    unresolved: []
  })
})

test('URLs without a scheme, or a path with a Host header, become absolute', () => {
  assert.equal(absoluteUrl('localhost:8080/x', []), 'http://localhost:8080/x')
  assert.equal(absoluteUrl('/api', [['Host', 'example.com']]), 'http://example.com/api')
  assert.equal(absoluteUrl('/api', [['host', 'example.com:443']]), 'https://example.com/api')
  assert.equal(absoluteUrl('https://a.test', []), 'https://a.test')
})
