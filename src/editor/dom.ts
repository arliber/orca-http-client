// A tiny view layer: `h()` builds DOM, `morph()` patches the live tree to match a new one. The
// patch keeps elements in place (matched by `key`, else by tag and position), so a field the
// person is typing in keeps its focus, caret and native undo while the file changes under it.

type Child = Node | string | number | null | undefined | false | Child[]
export type Props = Record<string, unknown> | null

const PROPS = Symbol('props')
const KEY = Symbol('key')
const HTML = Symbol('html')

type Tagged = Element & {
  [PROPS]?: Record<string, unknown>
  [KEY]?: string
  [HTML]?: string
}

/** Properties set as DOM properties rather than attributes. */
const LIVE = new Set(['value', 'checked', 'selected', 'disabled', 'readOnly', 'indeterminate'])
const SVG_NS = 'http://www.w3.org/2000/svg'

export function h(tag: string, props: Props = null, ...children: Child[]): HTMLElement {
  const el = (tag === 'svg' || tag === 'path' ? document.createElementNS(SVG_NS, tag) : document.createElement(tag)) as unknown as Tagged
  const own: Record<string, unknown> = {}
  if (props) {
    for (const [name, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) {
        if (LIVE.has(name)) own[name] = value ?? false
        continue
      }
      if (name === 'key') el[KEY] = String(value)
      else if (name === 'html') el[HTML] = String(value)
      else if (name.startsWith('on') || LIVE.has(name)) own[name] = value
      else if (name === 'class') el.setAttribute('class', String(value))
      else if (name === 'style' && typeof value === 'object') {
        el.setAttribute(
          'style',
          Object.entries(value as Record<string, string | number>)
            .map(([k, v]) => `${k}:${v}`)
            .join(';')
        )
      } else el.setAttribute(name, value === true ? '' : String(value))
    }
  }
  el[PROPS] = own
  if (el[HTML] !== undefined) {
    el.innerHTML = el[HTML]!
  } else {
    appendChildren(el, children)
  }
  // After the children: a <select>'s value needs its options in place.
  for (const [name, value] of Object.entries(own)) (el as unknown as Record<string, unknown>)[name] = value
  return el as unknown as HTMLElement
}

function appendChildren(parent: Element, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue
    if (Array.isArray(child)) appendChildren(parent, child)
    else if (child instanceof Node) parent.appendChild(child)
    else parent.appendChild(document.createTextNode(String(child)))
  }
}

function keyOf(node: Node): string | undefined {
  return (node as Tagged)[KEY]
}

function sameKind(a: Node, b: Node): boolean {
  return a.nodeType === b.nodeType && a.nodeName === b.nodeName && keyOf(a) === keyOf(b)
}

function isFocused(el: Element): boolean {
  return el.ownerDocument.activeElement === el
}

/**
 * Makes `live` look like `next`. `force` also updates the value of the focused field (the file
 * changed outside the editor, so what the person sees would be stale).
 */
export function morph(live: Node, next: Node, force = false): Node {
  if (!sameKind(live, next)) {
    live.parentNode?.replaceChild(next, live)
    return next
  }
  if (live.nodeType === Node.TEXT_NODE) {
    if (live.nodeValue !== next.nodeValue) live.nodeValue = next.nodeValue
    return live
  }
  const a = live as Tagged
  const b = next as Tagged
  // Attributes.
  for (const attr of Array.from(a.attributes)) {
    if (!b.hasAttribute(attr.name)) a.removeAttribute(attr.name)
  }
  for (const attr of Array.from(b.attributes)) {
    if (a.getAttribute(attr.name) !== attr.value) a.setAttribute(attr.name, attr.value)
  }
  // Raw HTML (highlighted code, icons) replaces the children wholesale when it changes.
  if (b[HTML] !== undefined || a[HTML] !== undefined) {
    if (a[HTML] !== b[HTML]) {
      a.innerHTML = b[HTML] ?? ''
      a[HTML] = b[HTML]
      if (b[HTML] === undefined) morphChildren(a, b, force)
    }
  } else {
    morphChildren(a, b, force)
  }
  // Handlers and live properties, after the children (a <select> needs its options first).
  const oldProps = a[PROPS] ?? {}
  const newProps = b[PROPS] ?? {}
  const target = a as unknown as Record<string, unknown>
  for (const name of Object.keys(oldProps)) {
    if (!(name in newProps)) target[name] = name.startsWith('on') ? null : name === 'value' ? '' : false
  }
  const typing = isFocused(a) && !force
  for (const [name, value] of Object.entries(newProps)) {
    if (name === 'value' && typing) continue
    if (target[name] !== value) target[name] = value
  }
  a[PROPS] = newProps
  return a
}

function morphChildren(live: Element, next: Element, force: boolean): void {
  const incoming = Array.from(next.childNodes)
  const existing = Array.from(live.childNodes)
  const byKey = new Map<string, Node>()
  for (const node of existing) {
    const key = keyOf(node)
    if (key !== undefined) byKey.set(key, node)
  }
  const used = new Set<Node>()
  let cursor = 0
  incoming.forEach((node, i) => {
    const key = keyOf(node)
    let match: Node | undefined
    if (key !== undefined) {
      match = byKey.get(key)
      if (match && used.has(match)) match = undefined
    } else {
      while (cursor < existing.length && (used.has(existing[cursor]) || keyOf(existing[cursor]) !== undefined)) cursor++
      if (cursor < existing.length && sameKind(existing[cursor], node)) match = existing[cursor++]
    }
    const at = live.childNodes[i] ?? null
    if (match) {
      used.add(match)
      if (match !== at) live.insertBefore(match, at)
      morph(match, node, force)
    } else {
      live.insertBefore(node, at)
    }
  })
  while (live.childNodes.length > incoming.length) live.removeChild(live.lastChild!)
}
