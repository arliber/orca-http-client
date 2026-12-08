// The editor: a request list and file variables on the left, the selected request and its
// response on the right. State lives here; the file text is the only thing saved, and every
// change goes through `commit`, which splices the text (model/edit.ts) and hands it to Orca.
import type { EditorSession } from 'orca/frame'
import type { SendInput, SendResult, SendSuccess } from '../protocol'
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
  toggleHeader,
  VARIABLE_NAME
} from '../model/edit'
import { HEADER_NAME, displayName, hasMetadata, metadataValue, parse, type HttpFile, type Request } from '../model/parse'
import { splitUrl, type QueryParam } from '../model/url'
import { fileVariables, resolveRequest, substitute, type ResolvedRequest } from '../model/variables'
import { h, morph } from './dom'
import {
  COMMON_HEADERS,
  CONTENT_TYPES,
  copyText,
  formatBytes,
  formatJsonBody,
  formatMs,
  prettyJson,
  statusClass,
  toCurl
} from './format'
import {
  bodyLanguage,
  escapeHtml,
  highlightBody,
  highlightJson,
  highlightUrl,
  highlightXml,
  type VariableCheck
} from './highlight'
import { icons } from './icons'

type Tab = 'params' | 'headers' | 'body'
type ResponseTab = 'body' | 'headers' | 'request'

type Exchange =
  | { state: 'sending'; id: string; startedAt: number; resolved: ResolvedRequest }
  | { state: 'done'; id: string; result: SendResult; resolved: ResolvedRequest }

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
const DEFAULT_TIMEOUT_MS = 30_000
/** The bridge takes at most 64 KiB of input. */
const INPUT_LIMIT = 63 * 1024
const isMac = /Mac|iPhone|iPad/.test(navigator.platform)
const MOD = isMac ? '⌘' : 'Ctrl+'

function uuid(): string {
  return crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n))
}

function methodLabel(method: string): string {
  if (method === 'DELETE') return 'DEL'
  if (method === 'OPTIONS') return 'OPT'
  return method.slice(0, 5)
}

function shortUrl(url: string): string {
  return url.replace(/^https?:\/\//i, '')
}

function iconButton(icon: keyof typeof icons, title: string, onclick: (event: MouseEvent) => void, extra: Record<string, unknown> = {}) {
  return h('button', { class: 'icon-btn', type: 'button', title, 'aria-label': title, onclick, html: icons[icon], ...extra })
}

export function createApp(root: HTMLElement, doc: EditorSession<string>): void {
  const stored = (key: string, fallback: number) => {
    const value = Number(localStorage.getItem(key))
    return Number.isFinite(value) && value > 0 ? value : fallback
  }
  const state = {
    text: doc.value,
    file: parse(doc.value),
    selected: 0,
    tab: 'params' as Tab,
    responseTab: 'body' as ResponseTab,
    pretty: true,
    exchanges: new Map<number, Exchange>(),
    split: clamp(stored('http-client.split', 0.48), 0.15, 0.85),
    drag: null as { from: number; over: number | null; after: boolean } | null,
    toast: null as string | null,
    focus: null as string | null
  }
  const undo: string[] = []
  const redo: string[] = []
  let lastChange: { key: string; at: number } | null = null
  let toastTimer: ReturnType<typeof setTimeout> | undefined
  let ticker: ReturnType<typeof setInterval> | undefined
  const prettyCache = new WeakMap<SendSuccess, string | null>()
  const htmlCache = new WeakMap<SendSuccess, string>()

  // Pick a starting tab that shows something.
  const first = state.file.requests[0]
  if (first) state.tab = initialTab(first)

  function initialTab(request: Request): Tab {
    if (request.bodyEnd > request.bodyStart) return 'body'
    if (splitUrl(request.url).params.length > 0) return 'params'
    if (request.headers.length > 0) return 'headers'
    return 'params'
  }

  // ---- State changes ---------------------------------------------------------------------

  function setText(next: string) {
    state.text = next
    state.file = parse(next)
    state.selected = clamp(state.selected, 0, Math.max(0, state.file.requests.length - 1))
  }

  /** Records `next` as the new file text and sends it to Orca. `coalesce` merges typing. */
  function commit(next: string, coalesce?: string) {
    if (doc.readOnly || next === state.text) return
    const now = Date.now()
    if (!(coalesce && lastChange?.key === coalesce && now - lastChange.at < 1500)) {
      undo.push(state.text)
      if (undo.length > 200) undo.shift()
    }
    redo.length = 0
    lastChange = coalesce ? { key: coalesce, at: now } : null
    setText(next)
    doc.change(next)
    render()
  }

  function historyStep(from: string[], to: string[]) {
    const previous = from.pop()
    if (previous === undefined || doc.readOnly) return
    to.push(state.text)
    lastChange = null
    setText(previous)
    doc.change(previous)
    render(true)
  }

  /** Keeps responses with their requests when requests are added, removed or moved. */
  function remap(map: (index: number) => number | null) {
    const next = new Map<number, Exchange>()
    for (const [index, exchange] of state.exchanges) {
      const to = map(index)
      if (to !== null) next.set(to, exchange)
    }
    state.exchanges = next
  }

  function select(index: number) {
    if (index === state.selected) return
    state.selected = index
    const request = state.file.requests[index]
    if (request && state.tab === 'body' && request.bodyEnd === request.bodyStart && !/^(POST|PUT|PATCH)$/.test(request.method)) {
      state.tab = initialTab(request)
    }
    render()
  }

  function newRequest() {
    const { text, index } = addRequest(state.text, null)
    commit(text)
    state.selected = index
    state.tab = 'params'
    state.focus = `[data-field="url:${index}"]`
    render()
  }

  function duplicate(index: number) {
    const { text, index: copy } = duplicateRequest(state.text, index)
    remap((i) => (i >= copy ? i + 1 : i))
    commit(text)
    state.selected = copy
    render()
  }

  function remove(index: number) {
    const exchange = state.exchanges.get(index)
    if (exchange?.state === 'sending') cancel(exchange.id)
    remap((i) => (i === index ? null : i > index ? i - 1 : i))
    commit(deleteRequest(state.text, index))
    state.selected = clamp(index, 0, Math.max(0, state.file.requests.length - 1))
    render()
  }

  function move(from: number, to: number) {
    const count = state.file.requests.length
    if (from === to || to < 0 || to >= count) return
    const order = [...Array(count).keys()]
    order.splice(from, 1)
    order.splice(to, 0, from)
    remap((i) => order.indexOf(i))
    commit(moveRequest(state.text, from, to))
    state.selected = to
    render()
  }

  function toast(message: string) {
    state.toast = message
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => {
      state.toast = null
      render()
    }, 1800)
    render()
  }

  // ---- Sending ---------------------------------------------------------------------------

  async function send(index: number) {
    const request = state.file.requests[index]
    if (!request) return
    const current = state.exchanges.get(index)
    if (current?.state === 'sending') return cancel(current.id)
    if (request.kind === 'curl') return toast('cURL commands can be sent from Source with REST Client')
    const resolved = resolveRequest(request, fileVariables(state.file))
    const seconds = Number(metadataValue(request, 'timeout'))
    const timeoutMs = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : DEFAULT_TIMEOUT_MS
    const id = uuid()
    const input: SendInput = {
      id,
      method: resolved.method,
      url: resolved.url,
      headers: resolved.headers,
      body: resolved.body,
      timeoutMs,
      followRedirects: !hasMetadata(request, 'no-redirect')
    }
    const startedAt = performance.now()
    state.exchanges.set(index, { state: 'sending', id, startedAt, resolved })
    if (state.responseTab === 'headers') state.responseTab = 'body'
    render()
    startTicker()
    let result: SendResult
    if (JSON.stringify(input).length > INPUT_LIMIT) {
      result = {
        ok: false,
        kind: 'invalid_request',
        title: 'The request is too large to send from the editor',
        hint: 'Bodies over about 60 KB are not supported yet.',
        timings: { total: 0 }
      }
    } else {
      try {
        result = await orca.plugin.request('http.send', input, {
          timeoutMs: Math.min(120_000, timeoutMs + 10_000)
        })
      } catch (error) {
        const code = (error as { code?: string }).code
        result = {
          ok: false,
          kind: code === 'timeout' ? 'timeout' : 'unknown',
          title: code === 'unavailable' ? "The HTTP Client's worker isn't running" : 'The request could not be sent',
          hint: code === 'unavailable' ? 'Check that the plugin is enabled and approved in Settings → Plugins.' : undefined,
          code,
          detail: error instanceof Error ? error.message : String(error),
          timings: { total: Math.round(performance.now() - startedAt) }
        }
      }
    }
    // The request may have moved while it ran; find it by id.
    for (const [at, exchange] of state.exchanges) {
      if (exchange.id === id) state.exchanges.set(at, { state: 'done', id, result, resolved })
    }
    render()
  }

  function cancel(id: string) {
    void orca.plugin.request('http.cancel', { id }).catch(() => undefined)
  }

  function startTicker() {
    if (ticker !== undefined) return
    ticker = setInterval(() => {
      const busy = [...state.exchanges.values()].some((e) => e.state === 'sending')
      if (!busy) {
        clearInterval(ticker)
        ticker = undefined
      }
      render()
    }, 100)
  }

  // ---- Fields ----------------------------------------------------------------------------

  /** What a field shows: the live value while the person types in it, else the file's. */
  function live(field: string, value: string): string {
    const active = document.activeElement as HTMLInputElement | null
    return active?.dataset?.field === field ? active.value : value
  }

  function variableCheck(): VariableCheck {
    const vars = fileVariables(state.file)
    const seen = new Map<string, boolean>()
    return (expression) => {
      let ok = seen.get(expression)
      if (ok === undefined) {
        ok = substitute(`{{${expression}}}`, vars).unresolved.length === 0
        seen.set(expression, ok)
      }
      return ok
    }
  }

  function rowOf(event: Event): HTMLElement | null {
    return (event.target as HTMLElement).closest('[data-row]')
  }

  function inputIn(row: HTMLElement | null, name: string): HTMLInputElement | null {
    return row?.parentElement?.querySelector(`[data-row="${row.dataset.row}"][data-part="${name}"] input`) ?? null
  }

  // ---- Views -----------------------------------------------------------------------------

  function render(force = false) {
    morph(root.firstElementChild ?? root.appendChild(h('div')), view(), force)
    if (state.focus) {
      const target = root.querySelector<HTMLInputElement>(state.focus)
      state.focus = null
      if (target) {
        target.focus()
        target.select?.()
      }
    }
    syncOverlays()
  }

  function view(): HTMLElement {
    const { file } = state
    return h(
      'div',
      { id: 'app', class: doc.readOnly ? 'readonly' : '' },
      sideView(file),
      file.requests.length === 0 ? blankView() : mainView(file.requests[state.selected]),
      h('datalist', { id: 'common-headers' }, ...COMMON_HEADERS.map((name) => h('option', { value: name }))),
      state.toast ? h('div', { class: 'toast', role: 'status' }, state.toast) : null
    )
  }

  function sideView(file: HttpFile): HTMLElement {
    return h(
      'aside',
      { class: 'side' },
      h(
        'div',
        { class: 'section-head' },
        h('span', null, 'Requests'),
        file.requests.length ? h('span', { class: 'count' }, String(file.requests.length)) : null,
        h('span', { class: 'grow' }),
        doc.readOnly ? null : iconButton('plus', 'New request', newRequest)
      ),
      h(
        'div',
        { class: 'list', tabindex: '0', role: 'listbox', 'aria-label': 'Requests', onkeydown: listKeys },
        file.requests.length === 0 ? h('div', { class: 'empty-list' }, 'No requests yet.') : null,
        ...file.requests.map((request) => itemView(request))
      ),
      variablesView(file)
    )
  }

  function itemView(request: Request): HTMLElement {
    const i = request.index
    const exchange = state.exchanges.get(i)
    const named = request.name !== null || request.title !== ''
    const drag = state.drag
    let dropClass = ''
    if (drag && drag.over === i && drag.from !== i) dropClass = drag.after ? ' drop-after' : ' drop-before'
    let dot: HTMLElement | null = null
    if (exchange?.state === 'sending') dot = h('span', { class: 'spinner', style: 'width:9px;height:9px;border-width:1.5px' })
    else if (exchange?.state === 'done') {
      const status = exchange.result.ok ? statusClass(exchange.result.status) : 'server'
      dot = h('span', { class: 'dot', 'data-status': status })
    }
    return h(
      'div',
      {
        key: `req:${i}`,
        class: `item${i === state.selected ? ' selected' : ''}${drag?.from === i ? ' dragging' : ''}${dropClass}`,
        role: 'option',
        'aria-selected': String(i === state.selected),
        title: `${request.method} ${request.url}`,
        draggable: doc.readOnly ? undefined : 'true',
        onclick: () => select(i),
        ondblclick: () => {
          state.focus = '.title-input'
          render()
        },
        ondragstart: (event: DragEvent) => {
          state.drag = { from: i, over: null, after: false }
          event.dataTransfer?.setData('text/plain', String(i))
          if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
          render()
        },
        ondragover: (event: DragEvent) => {
          if (!state.drag) return
          event.preventDefault()
          const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
          const after = event.clientY > box.top + box.height / 2
          if (state.drag.over !== i || state.drag.after !== after) {
            state.drag = { ...state.drag, over: i, after }
            render()
          }
        },
        ondrop: (event: DragEvent) => {
          event.preventDefault()
          const d = state.drag
          state.drag = null
          if (!d) return render()
          const insertAt = d.after ? i + 1 : i
          const to = insertAt > d.from ? insertAt - 1 : insertAt
          if (to !== d.from) move(d.from, to)
          else render()
        },
        ondragend: () => {
          state.drag = null
          render()
        }
      },
      h('span', { class: 'method', 'data-method': request.method }, request.kind === 'curl' ? 'CURL' : methodLabel(request.method)),
      h('span', { class: `label${named ? '' : ' url'}` }, named ? displayName(request) : shortUrl(request.url)),
      dot,
      doc.readOnly
        ? null
        : h(
            'span',
            { class: 'actions' },
            iconButton('copy', 'Duplicate', (event) => {
              event.stopPropagation()
              duplicate(i)
            }),
            iconButton(
              'trash',
              'Delete',
              (event) => {
                event.stopPropagation()
                remove(i)
              },
              { class: 'icon-btn danger' }
            )
          )
    )
  }

  function listKeys(event: KeyboardEvent) {
    const count = state.file.requests.length
    if (count === 0) return
    const i = state.selected
    const mod = event.metaKey || event.ctrlKey
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      const to = clamp(i + (event.key === 'ArrowUp' ? -1 : 1), 0, count - 1)
      if (event.altKey) move(i, to)
      else select(to)
    } else if ((event.key === 'Backspace' || event.key === 'Delete') && !doc.readOnly) {
      event.preventDefault()
      remove(i)
    } else if (mod && event.key.toLowerCase() === 'd' && !doc.readOnly) {
      event.preventDefault()
      duplicate(i)
    } else if (event.key === 'Enter' && !mod) {
      event.preventDefault()
      state.focus = `[data-field="url:${i}"]`
      render()
    }
  }

  function variablesView(file: HttpFile): HTMLElement {
    const vars = file.variables
    const readOnly = doc.readOnly
    const draftKey = vars.length
    return h(
      'section',
      { class: 'vars' },
      h(
        'div',
        { class: 'section-head' },
        h('span', null, 'Variables'),
        vars.length ? h('span', { class: 'count' }, String(vars.length)) : null,
        h('span', { class: 'grow' }),
        readOnly
          ? null
          : iconButton('plus', 'New variable', () => {
              state.focus = '.var-row.draft .name'
              render()
            })
      ),
      h(
        'div',
        { class: 'vars-body' },
        ...vars.map((variable) =>
          h(
            'div',
            { key: `var:${variable.index}`, class: 'var-row', title: `@${variable.name} = ${variable.value}` },
            h('input', {
              class: 'name',
              type: 'text',
              value: variable.name,
              spellcheck: 'false',
              readOnly,
              'aria-label': 'Variable name',
              oninput: (event: Event) => {
                const input = event.target as HTMLInputElement
                const ok = VARIABLE_NAME.test(input.value.trim())
                input.classList.toggle('invalid', !ok)
                if (ok) commit(setVariable(state.text, variable.index, input.value, variable.value), `var:${variable.index}`)
              },
              onblur: () => render()
            }),
            h('input', {
              class: 'value',
              type: 'text',
              value: variable.value,
              spellcheck: 'false',
              readOnly,
              'aria-label': `Value of ${variable.name}`,
              oninput: (event: Event) =>
                commit(
                  setVariable(state.text, variable.index, variable.name, (event.target as HTMLInputElement).value),
                  `var:${variable.index}`
                ),
              onblur: () => render()
            }),
            readOnly ? h('span') : iconButton('x', `Remove @${variable.name}`, () => commit(removeVariable(state.text, variable.index)), { class: 'icon-btn danger' })
          )
        ),
        readOnly
          ? null
          : h(
              'div',
              { key: `var:${draftKey}`, class: 'var-row draft' },
              h('input', {
                class: 'name',
                type: 'text',
                placeholder: 'name',
                spellcheck: 'false',
                'aria-label': 'New variable name',
                oninput: (event: Event) => {
                  const input = event.target as HTMLInputElement
                  const value = (input.parentElement?.querySelector('.value') as HTMLInputElement | null)?.value ?? ''
                  if (VARIABLE_NAME.test(input.value.trim())) commit(addVariable(state.text, input.value, value), `var:${draftKey}`)
                }
              }),
              h('input', { class: 'value', type: 'text', placeholder: 'value', spellcheck: 'false', 'aria-label': 'New variable value' }),
              h('span')
            ),
        vars.length === 0
          ? h('div', { class: 'var-note' }, 'Use them as {{name}} in a URL, header or body.')
          : null
      )
    )
  }

  function blankView(): HTMLElement {
    return h(
      'main',
      { class: 'main' },
      h(
        'div',
        { class: 'blank', style: 'flex:1' },
        h('div', { class: 'big' }, 'No requests in this file'),
        h('div', null, 'Requests are separated by ### lines.'),
        doc.readOnly ? null : h('button', { class: 'primary-btn', type: 'button', onclick: newRequest, html: `${icons.plus}<span>New request</span>` })
      )
    )
  }

  function mainView(request: Request): HTMLElement {
    const check = variableCheck()
    return h(
      'main',
      { class: 'main' },
      requestHead(request, check),
      noticeView(request),
      h('div', { class: 'request-pane', style: `flex:${state.split} 1 0` }, ...requestTabs(request, check)),
      h('div', { class: 'splitter', role: 'separator', 'aria-orientation': 'horizontal', onpointerdown: startSplit }),
      h('section', { class: 'response', style: `flex:${1 - state.split} 1 0` }, ...responseView(request, check))
    )
  }

  function requestHead(request: Request, check: VariableCheck): HTMLElement {
    const i = request.index
    const exchange = state.exchanges.get(i)
    const sending = exchange?.state === 'sending'
    const readOnly = doc.readOnly
    const url = live(`url:${i}`, request.url)
    const methods = METHODS.includes(request.method) ? METHODS : [...METHODS, request.method]
    return h(
      'div',
      { class: 'request-head' },
      h('input', {
        class: 'title-input',
        type: 'text',
        value: request.name ?? request.title,
        placeholder: 'Untitled request',
        spellcheck: 'false',
        readOnly,
        'aria-label': 'Request name',
        title: request.name !== null ? 'Written as # @name' : 'Written as the ### title',
        oninput: (event: Event) => commit(setName(state.text, i, (event.target as HTMLInputElement).value), `name:${i}`),
        onkeydown: (event: KeyboardEvent) => {
          if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
        },
        onblur: () => render()
      }),
      h(
        'div',
        { class: 'url-bar' },
        request.kind === 'curl'
          ? null
          : h(
              'select',
              {
                class: 'method-select',
                'data-method': request.method,
                value: request.method,
                disabled: readOnly,
                'aria-label': 'Method',
                onchange: (event: Event) => commit(setMethod(state.text, i, (event.target as HTMLSelectElement).value))
              },
              ...methods.map((method) => h('option', { value: method }, method))
            ),
        h(
          'div',
          { class: 'code url-field' },
          h('pre', { html: `${highlightUrl(url, check)} ` }),
          h('input', {
            type: 'text',
            'data-field': `url:${i}`,
            value: request.url,
            placeholder: 'https://example.com/path',
            spellcheck: 'false',
            autocomplete: 'off',
            readOnly: readOnly || request.kind === 'curl',
            'aria-label': 'URL',
            oninput: (event: Event) => {
              const input = event.target as HTMLInputElement
              const pre = input.previousElementSibling as HTMLElement
              pre.innerHTML = `${highlightUrl(input.value, check)} `
              if (input.value.trim()) commit(setUrl(state.text, i, input.value), `url:${i}`)
            },
            onkeydown: (event: KeyboardEvent) => {
              // Cmd/Ctrl+Enter is handled once, for the whole editor, below.
              if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.isComposing) {
                event.preventDefault()
                void send(i)
              }
            },
            onblur: () => render()
          })
        ),
        h(
          'button',
          {
            class: `send-btn${sending ? ' cancel' : ''}`,
            type: 'button',
            title: sending ? 'Cancel (Esc)' : `Send (${MOD}Enter)`,
            onclick: () => void send(i),
            html: sending
              ? `${icons.stop}<span>Cancel</span>`
              : `<span>Send</span><kbd>${isMac ? '⌘↵' : 'Ctrl ↵'}</kbd>`
          }
        )
      )
    )
  }

  function noticeView(request: Request): HTMLElement | null {
    const notes: string[] = []
    if (request.kind === 'curl') notes.push('This request is a cURL command. Edit it in Source; it can’t be sent from here yet.')
    if (request.hasHandler) notes.push('Its response handler (<code>&gt; {% … %}</code>) is kept in the file but not run here.')
    if (request.metadata.some((m) => m.key === 'prompt')) notes.push('<code># @prompt</code> variables aren’t asked for here; they stay unresolved.')
    if (notes.length === 0) return null
    return h('div', { class: 'notice', html: notes.join('<br>') })
  }

  function requestTabs(request: Request, check: VariableCheck): (HTMLElement | null)[] {
    if (request.kind === 'curl') return [h('pre', { class: 'pane-scroll mono', style: 'margin:0' }, request.url)]
    const params = splitUrl(request.url).params
    const enabled = request.headers.filter((header) => header.enabled).length
    const hasBody = request.bodyEnd > request.bodyStart
    const tab = (id: Tab, label: string, n?: string | null) =>
      h(
        'button',
        { class: `tab${state.tab === id ? ' active' : ''}`, type: 'button', onclick: () => ((state.tab = id), render()) },
        label,
        n ? h('span', { class: 'n' }, n) : null
      )
    const tabs = h(
      'div',
      { class: 'tabs', role: 'tablist' },
      tab('params', 'Params', params.length ? String(params.length) : null),
      tab('headers', 'Headers', enabled ? String(enabled) : null),
      tab('body', 'Body', hasBody ? '●' : null)
    )
    if (state.tab === 'params') return [tabs, paramsView(request, params)]
    if (state.tab === 'headers') return [tabs, headersView(request)]
    return [tabs, ...bodyView(request, check)]
  }

  function kvHead(labels: string[]): HTMLElement[] {
    return labels.map((label, k) => h('div', { class: `head${k === labels.length - 1 ? ' last end' : ''}` }, label))
  }

  function paramsView(request: Request, params: QueryParam[]): HTMLElement {
    const i = request.index
    const readOnly = doc.readOnly
    const write = (next: QueryParam[], key: string) => commit(setParams(state.text, i, next), key)
    const cells: HTMLElement[] = [...kvHead(['Key', 'Value', ''])]
    const rows = readOnly ? params.length : params.length + 1
    for (let k = 0; k < rows; k++) {
      const param = params[k]
      const isDraft = param === undefined
      const bottom = k === rows - 1 ? ' bottom' : ''
      const update = (event: Event, part: 'key' | 'value') => {
        const input = event.target as HTMLInputElement
        const row = rowOf(event)
        const other = inputIn(row, part === 'key' ? 'value' : 'key')?.value ?? ''
        const key = part === 'key' ? input.value : other
        const value = part === 'value' ? input.value : other
        if (key === '' && value === '') return
        const next = params.slice()
        next[k] = { key, value, hasValue: value !== '' || (param?.hasValue ?? true) }
        write(next, `param:${i}:${k}`)
      }
      const blur = () => {
        const p = parse(state.text).requests[i]
        const current = p ? splitUrl(p.url).params : []
        const row = root.querySelectorAll(`[data-row="p${k}"] input`) as NodeListOf<HTMLInputElement>
        if (!isDraft && row.length === 2 && row[0].value === '' && row[1].value === '' && current[k]) {
          commit(setParams(state.text, i, current.filter((_, n) => n !== k)))
        } else render()
      }
      cells.push(
        h('div', { key: `p${k}:key`, 'data-row': `p${k}`, 'data-part': 'key', class: bottom },
          h('input', { type: 'text', value: param?.key ?? '', placeholder: isDraft ? 'Add a param' : '', spellcheck: 'false', readOnly, 'aria-label': 'Param name', oninput: (e: Event) => update(e, 'key'), onblur: blur })
        ),
        h('div', { key: `p${k}:value`, 'data-row': `p${k}`, 'data-part': 'value', class: bottom },
          h('input', { type: 'text', value: param?.value ?? '', placeholder: isDraft ? 'value' : '', spellcheck: 'false', readOnly, 'aria-label': 'Param value', oninput: (e: Event) => update(e, 'value'), onblur: blur })
        ),
        h('div', { key: `p${k}:del`, class: `last end${bottom}` },
          isDraft || readOnly ? null : iconButton('x', 'Remove param', () => commit(setParams(state.text, i, params.filter((_, n) => n !== k))), { class: 'icon-btn danger' })
        )
      )
    }
    return h(
      'div',
      { class: 'pane-scroll' },
      h('div', { class: 'kv no-toggle' }, ...cells),
      h('p', { class: 'pane-note', html: 'Params are the URL’s query string, written as typed: <code>{{vars}}</code> and <code>%20</code> stay as they are.' })
    )
  }

  function headersView(request: Request): HTMLElement {
    const i = request.index
    const readOnly = doc.readOnly
    const cells: HTMLElement[] = [...kvHead(['', 'Header', 'Value', ''])]
    const rows: { header: Request['headers'][number] | null; line: number }[] = request.headers.map((header) => ({ header, line: header.line }))
    if (!readOnly) rows.push({ header: null, line: request.headersEnd })
    rows.forEach(({ header, line }, k) => {
      const bottom = k === rows.length - 1 ? ' bottom' : ''
      const off = header && !header.enabled ? ' off' : ''
      const key = `h${line}`
      const nameInput = h('input', {
        type: 'text',
        value: header?.name ?? '',
        placeholder: header ? '' : 'Add a header',
        list: 'common-headers',
        spellcheck: 'false',
        readOnly,
        'aria-label': 'Header name',
        oninput: (event: Event) => {
          const input = event.target as HTMLInputElement
          const name = input.value.trim()
          const valid = HEADER_NAME.test(name)
          input.classList.toggle('invalid', name !== '' && !valid)
          if (!valid) return
          const value = inputIn(rowOf(event), 'value')?.value ?? ''
          commit(header ? setHeader(state.text, i, header.index, name, header.value) : addHeader(state.text, i, name, value), `header:${i}:${line}`)
        },
        onblur: (event: Event) => {
          const input = event.target as HTMLInputElement
          const value = inputIn(rowOf(event), 'value')?.value ?? ''
          if (header && input.value.trim() === '' && value.trim() === '') commit(removeHeader(state.text, i, header.index))
          else render()
        }
      })
      const valueInput = h('input', {
        type: 'text',
        value: header?.value ?? '',
        placeholder: header ? '' : 'value',
        spellcheck: 'false',
        readOnly,
        'aria-label': 'Header value',
        oninput: (event: Event) => {
          const input = event.target as HTMLInputElement
          if (header) commit(setHeader(state.text, i, header.index, header.name, input.value), `header:${i}:${line}`)
        },
        onblur: () => render()
      })
      cells.push(
        h('div', { key: `${key}:on`, class: `${off}${bottom}` },
          header
            ? h('input', {
                type: 'checkbox',
                checked: header.enabled,
                disabled: readOnly,
                title: header.enabled ? 'Comment this header out' : 'Send this header',
                'aria-label': `Send ${header.name}`,
                onchange: (event: Event) => commit(toggleHeader(state.text, i, header.index, (event.target as HTMLInputElement).checked))
              })
            : null
        ),
        h('div', { key: `${key}:name`, 'data-row': key, 'data-part': 'name', class: `${off}${bottom}` }, nameInput),
        h('div', { key: `${key}:value`, 'data-row': key, 'data-part': 'value', class: `${off}${bottom}` }, valueInput),
        h('div', { key: `${key}:del`, class: `last end${bottom}` },
          header && !readOnly ? iconButton('x', `Remove ${header.name}`, () => commit(removeHeader(state.text, i, header.index)), { class: 'icon-btn danger' }) : null
        )
      )
    })
    return h(
      'div',
      { class: 'pane-scroll' },
      h('div', { class: 'kv' }, ...cells),
      h('p', { class: 'pane-note', html: 'Unchecking a header comments its line out (<code># Name: value</code>), so it stays in the file but isn’t sent.' })
    )
  }

  function bodyView(request: Request, check: VariableCheck): HTMLElement[] {
    const i = request.index
    const readOnly = doc.readOnly
    const contentType = request.headers.find((header) => header.enabled && header.name.toLowerCase() === 'content-type')?.value ?? ''
    const body = live(`body:${i}`, request.body)
    const language = bodyLanguage(contentType, body)
    const known = CONTENT_TYPES.find((type) => (type.value ?? '') === contentType.split(';')[0].trim().toLowerCase())
    let hint: HTMLElement | null = null
    if (request.hasFileBody) {
      hint = h('span', { class: 'hint warn', title: 'Lines starting with < name a file to send' }, 'Sends a file (< path): not supported here yet')
    } else if (body.split('\n').some((line) => /^#{3,}/.test(line))) {
      hint = h('span', { class: 'hint warn' }, 'A line starting with ### starts a new request')
    } else if (contentType && !known) {
      hint = h('span', { class: 'hint', title: contentType }, contentType)
    }
    const tools = h(
      'div',
      { class: 'body-tools' },
      h(
        'div',
        { class: 'seg', role: 'group', 'aria-label': 'Content type' },
        ...CONTENT_TYPES.map((type) =>
          h(
            'button',
            {
              type: 'button',
              class: (type.value === null ? contentType === '' : known === type) ? 'on' : '',
              disabled: readOnly,
              title: type.value ? `Content-Type: ${type.value}` : 'No Content-Type header',
              onclick: () => commit(setContentType(state.text, i, type.value))
            },
            type.label
          )
        )
      ),
      h('button', {
        class: 'text-btn ghost',
        type: 'button',
        disabled: readOnly || language !== 'json' || !body.trim(),
        title: 'Format JSON',
        onclick: () => {
          const formatted = formatJsonBody(request.body)
          if (formatted === null) toast('The body isn’t valid JSON')
          else commit(setBody(state.text, i, formatted))
        },
        html: `${icons.braces}<span>Format</span>`
      }),
      hint
    )
    const editor = h(
      'div',
      { class: `code body-editor${readOnly ? ' readonly' : ''}` },
      h('pre', { html: `${highlightBody(body, language, check)}\n ` }),
      h('textarea', {
        'data-field': `body:${i}`,
        value: request.body,
        wrap: 'off',
        spellcheck: 'false',
        placeholder: /^(GET|HEAD)$/.test(request.method) ? 'No body (a GET usually has none)' : 'Request body',
        readOnly,
        'aria-label': 'Request body',
        oninput: (event: Event) => {
          const area = event.target as HTMLTextAreaElement
          const pre = area.previousElementSibling as HTMLElement
          pre.innerHTML = `${highlightBody(area.value, bodyLanguage(contentType, area.value), check)}\n `
          syncOverlay(area)
          commit(setBody(state.text, i, area.value), `body:${i}`)
        },
        onkeydown: (event: KeyboardEvent) => {
          if (event.key === 'Tab' && !event.shiftKey && !event.metaKey && !event.ctrlKey && !readOnly) {
            event.preventDefault()
            document.execCommand('insertText', false, '  ')
          }
        },
        onblur: () => render()
      })
    )
    return [tools, editor]
  }

  // ---- Response --------------------------------------------------------------------------

  function responseView(request: Request, check: VariableCheck): HTMLElement[] {
    const exchange = state.exchanges.get(request.index)
    const result = exchange?.state === 'done' ? exchange.result : null
    const ok = result?.ok ? result : null
    const tab = (id: ResponseTab, label: string, n?: string | null) =>
      h(
        'button',
        { class: `tab${state.responseTab === id ? ' active' : ''}`, type: 'button', onclick: () => ((state.responseTab = id), render()) },
        label,
        n ? h('span', { class: 'n' }, n) : null
      )
    let status: HTMLElement | null = null
    let meta: HTMLElement | null = null
    if (exchange?.state === 'sending') {
      status = h('span', { class: 'sending' }, h('span', { class: 'spinner' }), `Sending… ${formatMs(performance.now() - exchange.startedAt)}`)
    } else if (ok) {
      status = h('span', { class: 'status', 'data-status': statusClass(ok.status) }, `${ok.status} ${ok.statusText}`.trim())
      const t = ok.timings
      const phases = [
        t.dns !== undefined ? `DNS ${formatMs(t.dns)}` : null,
        t.connect !== undefined ? `connected ${formatMs(t.connect)}` : null,
        t.tls !== undefined ? `TLS ${formatMs(t.tls)}` : null,
        t.firstByte !== undefined ? `first byte ${formatMs(t.firstByte)}` : null,
        `done ${formatMs(t.total)}`
      ].filter(Boolean)
      if (ok.redirects.length) phases.unshift(`last of ${ok.redirects.length + 1} requests:`)
      meta = h(
        'span',
        { class: 'meta' },
        h('span', { title: phases.join(' · ') }, h('b', null, formatMs(t.total))),
        h('span', { title: ok.encodedSize !== ok.size ? `${formatBytes(ok.encodedSize)} transferred` : '' }, h('b', null, formatBytes(ok.size))),
        ok.redirects.length ? h('span', { title: ok.redirects.map((r) => `${r.status} → ${r.url}`).join('\n') }, `${ok.redirects.length} redirect${ok.redirects.length > 1 ? 's' : ''}`) : null
      )
    } else if (result && !result.ok) {
      status = h('span', { class: 'status', 'data-status': result.kind === 'cancelled' ? 'info' : 'server' }, result.kind === 'cancelled' ? 'Cancelled' : 'Error')
      meta = result.timings.total ? h('span', { class: 'meta' }, formatMs(result.timings.total)) : null
    } else {
      status = h('span', { class: 'meta' }, 'Response')
    }
    const isJson = ok ? ok.bodyEncoding === 'text' && prettyOf(ok) !== null : false
    const tools: (HTMLElement | null)[] = []
    if (ok && state.responseTab === 'body') {
      if (isJson) {
        tools.push(
          h('div', { class: 'seg' },
            h('button', { type: 'button', class: state.pretty ? 'on' : '', onclick: () => ((state.pretty = true), render()) }, 'Pretty'),
            h('button', { type: 'button', class: state.pretty ? '' : 'on', onclick: () => ((state.pretty = false), render()) }, 'Raw')
          )
        )
      }
      if (ok.bodyEncoding === 'text') tools.push(iconButton('copy', 'Copy body', () => toast(copyText(ok.body) ? 'Body copied' : 'Couldn’t copy')))
      if (orca.files) tools.push(iconButton('download', 'Save body as…', () => void saveBody(ok, request)))
    }
    const head = h(
      'div',
      { class: 'resp-head' },
      status,
      meta,
      h(
        'div',
        { class: 'tabs', role: 'tablist' },
        tab('body', 'Body'),
        tab('headers', 'Headers', ok ? String(ok.headers.length) : null),
        tab('request', 'Request')
      ),
      h('span', { class: 'grow' }),
      h('div', { class: 'resp-tools' }, ...tools)
    )
    return [head, h('div', { class: 'resp-body' }, ...responseBody(request, exchange, check))]
  }

  function prettyOf(result: SendSuccess): string | null {
    if (!prettyCache.has(result)) {
      const looksJson = /json/i.test(result.contentType) || /^\s*[[{]/.test(result.body)
      prettyCache.set(result, looksJson && result.body.length < 2_000_000 ? prettyJson(result.body) : null)
    }
    return prettyCache.get(result) ?? null
  }

  function responseBody(request: Request, exchange: Exchange | undefined, check: VariableCheck): (HTMLElement | null)[] {
    if (state.responseTab === 'request') return [resolvedView(request, exchange, check)]
    if (!exchange) {
      return [
        h(
          'div',
          { class: 'resp-empty' },
          h('div', { class: 'big' }, 'Send the request to see its response'),
          h('div', { html: `<kbd class="key">${isMac ? '⌘' : 'Ctrl'}</kbd> <kbd class="key">↵</kbd>` })
        )
      ]
    }
    if (exchange.state === 'sending') {
      return [h('div', { class: 'resp-empty' }, h('div', { class: 'big' }, 'Waiting for the response…'), h('div', { html: 'Press <kbd class="key">Esc</kbd> to cancel' }))]
    }
    const result = exchange.result
    const banner = exchange.resolved.unresolved.length
      ? h('div', {
          class: 'resp-banner',
          html: `${icons.warning}<span>Sent with unresolved ${exchange.resolved.unresolved.map((name) => `<code>{{${escapeHtml(name)}}}</code>`).join(', ')}</span>`
        })
      : null
    if (!result.ok) {
      return [
        banner,
        h(
          'div',
          { class: `error-box${result.kind === 'cancelled' ? ' cancelled' : ''}` },
          h('span', { class: 'ico', html: result.kind === 'cancelled' ? icons.stop : icons.alert }),
          h('div', { class: 'title' }, result.title),
          result.hint ? h('div', { class: 'hint' }, ...result.hint.split('`').map((part, k) => (k % 2 ? h('code', {}, part) : part))) : h('div'),
          result.code || result.detail ? h('div', { class: 'detail' }, [result.code, result.detail].filter(Boolean).join(' · ')) : h('div')
        )
      ]
    }
    if (state.responseTab === 'headers') return [banner, headersTable(result)]
    const truncated = result.truncated
      ? h('div', { class: 'resp-banner', html: `${icons.warning}<span>Showing the first ${formatBytes(result.body.length)} of ${formatBytes(result.size)}.</span>` })
      : null
    if (result.bodyEncoding === 'base64') {
      if (/^image\//i.test(result.contentType) && !result.truncated) {
        return [banner, h('img', { src: `data:${result.contentType.split(';')[0]};base64,${result.body}`, alt: 'Response image' })]
      }
      return [banner, h('div', { class: 'resp-empty' }, h('div', { class: 'big' }, `Binary body, ${formatBytes(result.size)}`), h('div', null, result.contentType || 'no content type'))]
    }
    if (result.body === '') {
      return [banner, h('div', { class: 'resp-empty' }, h('div', null, result.status === 204 ? 'No content' : 'Empty body'))]
    }
    const pretty = state.pretty ? prettyOf(result) : null
    let html: string
    if (pretty !== null) {
      if (!htmlCache.has(result)) htmlCache.set(result, pretty.length < 400_000 ? highlightJson(pretty) : escapeHtml(pretty))
      html = htmlCache.get(result)!
      return [banner, truncated, h('pre', { html })]
    }
    if (state.pretty && /xml|html/i.test(result.contentType) && result.body.length < 400_000) {
      return [banner, truncated, h('pre', { class: 'wrap', html: highlightXml(result.body) })]
    }
    return [banner, truncated, h('pre', { class: 'wrap' }, result.body)]
  }

  function headersTable(result: SendSuccess): HTMLElement {
    const rows: HTMLElement[] = result.headers.map(([name, value]) => h('tr', null, h('td', null, name), h('td', null, value)))
    if (result.redirects.length) {
      rows.push(h('tr', { class: 'group' }, h('td', { colspan: '2' }, 'Redirects')))
      for (const redirect of result.redirects) rows.push(h('tr', null, h('td', null, String(redirect.status)), h('td', null, redirect.url)))
    }
    rows.push(h('tr', { class: 'group' }, h('td', { colspan: '2' }, `HTTP/${result.httpVersion}`)))
    return h('table', { class: 'headers-table' }, h('tbody', null, ...rows))
  }

  function resolvedView(request: Request, exchange: Exchange | undefined, check: VariableCheck): HTMLElement {
    const resolved = exchange?.resolved ?? resolveRequest(request, fileVariables(state.file))
    const sent = exchange !== undefined
    const contentType = resolved.headers.find(([name]) => name.toLowerCase() === 'content-type')?.[1] ?? ''
    return h(
      'div',
      { class: 'resolved mono' },
      h('div', { class: 'sub' }, sent ? 'What was sent, after variables:' : 'What Send will send, after variables:'),
      h('div', { class: 'line' }, h('span', { class: 'method', 'data-method': resolved.method }, resolved.method), ' ', resolved.url),
      ...resolved.headers.map(([name, value]) => h('div', { class: 'line' }, h('span', { class: 'hname' }, name), `: ${value}`)),
      resolved.body !== null ? h('pre', { html: highlightBody(resolved.body, bodyLanguage(contentType, resolved.body), check) }) : null,
      resolved.unresolved.length
        ? h('div', {
            class: 'resp-banner',
            style: 'margin:12px 0 0',
            html: `${icons.warning}<span>Unresolved: ${resolved.unresolved.map((name) => `<code>{{${escapeHtml(name)}}}</code>`).join(', ')}</span>`
          })
        : null,
      h(
        'div',
        { style: 'margin-top:12px' },
        h('button', {
          class: 'text-btn',
          type: 'button',
          onclick: () => toast(copyText(toCurl(resolved)) ? 'cURL command copied' : 'Couldn’t copy'),
          html: `${icons.terminal}<span>Copy as cURL</span>`
        })
      )
    )
  }

  async function saveBody(result: SendSuccess, request: Request) {
    if (!orca.files) return
    const type = result.contentType.split(';')[0].trim()
    const extension = /json/.test(type) ? 'json' : /xml/.test(type) ? 'xml' : /html/.test(type) ? 'html' : /^image\/(\w+)/.exec(type)?.[1] ?? 'txt'
    const name = (request.name ?? request.title) || 'response'
    const data =
      result.bodyEncoding === 'base64'
        ? Uint8Array.from(atob(result.body), (c) => c.charCodeAt(0)).buffer
        : result.body
    try {
      const { status } = await orca.files.saveAs({ suggestedName: `${name.replace(/[^\w.-]+/g, '-')}.${extension}`, mimeType: type || undefined, data })
      if (status === 'saved') toast('Saved')
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Couldn’t save')
    }
  }

  // ---- Splitter and overlays ---------------------------------------------------------------

  function startSplit(event: PointerEvent) {
    const handle = event.currentTarget as HTMLElement
    const main = handle.parentElement!
    const pane = main.querySelector('.request-pane') as HTMLElement
    const top = pane.getBoundingClientRect().top
    const bottom = main.getBoundingClientRect().bottom
    handle.setPointerCapture(event.pointerId)
    handle.classList.add('active')
    const onMove = (e: PointerEvent) => {
      state.split = clamp((e.clientY - top) / (bottom - top), 0.15, 0.85)
      render()
    }
    const onUp = () => {
      handle.classList.remove('active')
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', onUp)
      localStorage.setItem('http-client.split', String(state.split))
    }
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onUp)
  }

  function syncOverlay(field: HTMLInputElement | HTMLTextAreaElement) {
    const pre = field.previousElementSibling as HTMLElement | null
    if (!pre || pre.tagName !== 'PRE') return
    if (field.tagName === 'TEXTAREA') {
      pre.style.width = `${field.clientWidth}px`
      pre.style.height = `${field.clientHeight}px`
    }
    pre.scrollTop = field.scrollTop
    pre.scrollLeft = field.scrollLeft
  }

  function syncOverlays() {
    root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.code > input, .code > textarea').forEach(syncOverlay)
  }

  for (const type of ['scroll', 'input', 'keyup', 'keydown', 'click', 'select', 'focus', 'blur']) {
    root.addEventListener(
      type,
      (event) => {
        const target = event.target as HTMLElement
        if (target.matches?.('.code > input, .code > textarea')) {
          requestAnimationFrame(() => syncOverlay(target as HTMLInputElement))
        }
      },
      true
    )
  }
  new ResizeObserver(() => syncOverlays()).observe(root)

  // ---- Keys ------------------------------------------------------------------------------

  document.addEventListener('keydown', (event) => {
    const mod = isMac ? event.metaKey : event.ctrlKey
    const target = event.target as HTMLElement
    const inField = target.matches?.('input[type=text], textarea, [contenteditable]')
    const request = state.file.requests[state.selected]
    if (mod && event.key === 'Enter') {
      event.preventDefault()
      if (request) void send(request.index)
    } else if (event.key === 'Escape') {
      const exchange = request && state.exchanges.get(request.index)
      if (exchange?.state === 'sending') {
        event.preventDefault()
        cancel(exchange.id)
      }
    } else if (mod && !inField && event.key.toLowerCase() === 'z') {
      event.preventDefault()
      if (event.shiftKey) historyStep(redo, undo)
      else historyStep(undo, redo)
    } else if (mod && !inField && event.key.toLowerCase() === 'y' && !isMac) {
      event.preventDefault()
      historyStep(redo, undo)
    }
  })

  // ---- Outside changes and theme -------------------------------------------------------------

  doc.onReplace((value) => {
    if (value === state.text) return
    setText(value)
    render(true)
  })

  render()
}
