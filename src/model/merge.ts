// Three-way merge of .http text by request block, for when the file changes outside the editor
// (an agent writes it) while the editor has unsaved edits. Blocks one side changed take that
// side; a block both sides changed differently keeps both, outside's first, so nothing is lost
// and the file stays valid .http (the person sees a duplicated request and picks one).
import { bare, parse } from './parse'

/** The file cut into block texts that join back to it exactly. */
export function blockTexts(text: string): string[] {
  const file = parse(text)
  return file.blocks.map((block) => file.lines.slice(block.start, block.end).join(''))
}

type Hunk = { baseStart: number; baseEnd: number; sideStart: number; sideEnd: number }

/** Longest common subsequence pairs between a and b, as hunks of what differs. */
function diff(a: readonly string[], b: readonly string[]): Hunk[] {
  const n = a.length
  const m = b.length
  const table: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
    }
  }
  const hunks: Hunk[] = []
  let i = 0
  let j = 0
  let open: Hunk | null = null
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      if (open) hunks.push(open)
      open = null
      i++
      j++
      continue
    }
    open ??= { baseStart: i, baseEnd: i, sideStart: j, sideEnd: j }
    if (j < m && (i >= n || table[i][j + 1] >= table[i + 1][j])) {
      j++
      open.sideEnd = j
    } else {
      i++
      open.baseEnd = i
    }
  }
  if (open) hunks.push(open)
  return hunks
}

type Tagged = Hunk & { side: 'outside' | 'mine' }

/** A side's blocks for base range [start, end), given its hunks inside that range. */
function sidePart(
  base: readonly string[],
  side: readonly string[],
  hunks: readonly Hunk[],
  start: number,
  end: number
): string[] {
  const out: string[] = []
  let at = start
  for (const hunk of hunks) {
    out.push(...base.slice(at, hunk.baseStart), ...side.slice(hunk.sideStart, hunk.sideEnd))
    at = hunk.baseEnd
  }
  out.push(...base.slice(at, end))
  return out
}

function ensureEol(block: string, eol: string): string {
  return block === '' || block.endsWith('\n') ? block : block + eol
}

function withSeparator(block: string, eol: string): string {
  return /^#{3,}/.test(bare(block.split('\n')[0] ?? '')) ? block : `###${eol}${block}`
}

export function mergeHttp(base: string, outside: string, mine: string): string {
  if (mine === base || mine === outside) return outside
  if (outside === base) return mine
  const b = blockTexts(base)
  const o = blockTexts(outside)
  const m = blockTexts(mine)
  const all: Tagged[] = [
    ...diff(b, o).map((hunk) => ({ ...hunk, side: 'outside' as const })),
    ...diff(b, m).map((hunk) => ({ ...hunk, side: 'mine' as const }))
  ].sort((x, y) => x.baseStart - y.baseStart || x.baseEnd - y.baseEnd)
  const eol = mine.includes('\r\n') ? '\r\n' : '\n'
  const out: string[] = []
  let at = 0
  let k = 0
  while (k < all.length) {
    // A group: hunks whose base ranges overlap, or insertions at the same point.
    let end = all[k].baseEnd
    const start = all[k].baseStart
    const group: Tagged[] = [all[k++]]
    while (
      k < all.length &&
      (all[k].baseStart < end ||
        (all[k].baseStart === end && start === end && all[k].baseStart === all[k].baseEnd))
    ) {
      end = Math.max(end, all[k].baseEnd)
      group.push(all[k++])
    }
    out.push(...b.slice(at, start))
    const outsideIn = group.filter((hunk) => hunk.side === 'outside')
    const mineIn = group.filter((hunk) => hunk.side === 'mine')
    const outsidePart = sidePart(b, o, outsideIn, start, end)
    const minePart = sidePart(b, m, mineIn, start, end)
    if (mineIn.length === 0) {
      out.push(...outsidePart)
    } else if (outsideIn.length === 0) {
      out.push(...minePart)
    } else if (outsidePart.join('') === minePart.join('')) {
      out.push(...minePart)
    } else {
      out.push(...outsidePart, ...minePart.filter((block) => !outsidePart.includes(block)))
    }
    at = end
  }
  out.push(...b.slice(at))
  // Blocks that moved next to new neighbours still need their own line ends and separators.
  return out
    .map((block, i) => {
      let next = i < out.length - 1 ? ensureEol(block, eol) : block
      if (i > 0) next = withSeparator(next, eol)
      return next
    })
    .join('')
}
