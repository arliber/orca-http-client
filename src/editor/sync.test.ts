import { assert, mockEditorHost, test } from 'orca/testing'
import { setUrl } from '../model/edit'
import { parse } from '../model/parse'
import { start } from './sync'

const TEXT = '### a\nGET https://x.test/a\n\n### b\nGET https://x.test/b\n'

test('sends edits as the whole new text', async () => {
  const host = mockEditorHost({ text: TEXT })
  const doc = await start()
  assert.equal(doc.value, TEXT)
  doc.change(setUrl(doc.value, 0, 'https://x.test/a2'))
  await host.flush()
  assert.equal(parse(host.text!).requests[0].url, 'https://x.test/a2')
  doc.dispose()
  host.dispose()
})

test('an outside write to another request merges with an edit in flight', async () => {
  const host = mockEditorHost({ text: TEXT })
  const doc = await start()
  doc.change(setUrl(doc.value, 0, 'https://x.test/mine'))
  host.replace(setUrl(TEXT, 1, 'https://x.test/theirs')) // an agent writes the file first
  await host.flush()
  const requests = parse(host.text!).requests
  assert.equal(requests[0].url, 'https://x.test/mine')
  assert.equal(requests[1].url, 'https://x.test/theirs')
  doc.dispose()
  host.dispose()
})

test('an outside change with no local edits replaces the value', async () => {
  const host = mockEditorHost({ text: TEXT })
  const doc = await start()
  const seen: string[] = []
  doc.onReplace((value) => seen.push(value))
  const outside = setUrl(TEXT, 1, 'https://x.test/new')
  host.replace(outside)
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(doc.value, outside)
  assert.deepEqual(seen, [outside])
  doc.dispose()
  host.dispose()
})
