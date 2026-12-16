/** A value typed into a cell, independent of how it's stored or previewed. */
export type CellInput =
  | { kind: 'empty' }
  | { kind: 'number'; value: number }
  | { kind: 'text'; value: string }

/** Interpret what the user typed: numbers (also with a decimal comma) become numbers. */
export function parseCellInput(raw: string): CellInput {
  const trimmed = raw.trim()
  if (trimmed === '') return { kind: 'empty' }
  const normalized = /^[-+]?\d+,\d+$/.test(trimmed) ? trimmed.replace(',', '.') : trimmed
  if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(normalized)) {
    const n = Number(normalized)
    if (Number.isFinite(n)) return { kind: 'number', value: n }
  }
  return { kind: 'text', value: raw }
}
