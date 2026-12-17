// SPDX-License-Identifier: MIT
// Regression tests for the generated split-line-editor exact decimal parser
// (REV-ACC-4B-010): no IEEE-754 rounding, exact BigInt minor units, currency
// scale and fail-closed malformed input.
import { describe, it, expect } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join as joinPath } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { introspectSchemaFromDdl } from './introspect.js'
import { generateClientComponent } from './generate-client.js'
import type { CatalogComponent } from './types.js'

const require = createRequire(import.meta.url)

const BASE_BEHAVIOR = {
  notificationModes: [] as string[],
  audio: { errorBell: false, successChime: false },
  voiceHelp: false,
  autoFocus: false,
  confirmBeforeCancel: false,
}

const SPLIT_LINE_EDITOR: CatalogComponent = {
  name: 'split-line-editor',
  description: 'Multi-line balanced debit/credit editor',
  tier: 'prototype',
  parameters: { fields: [{ name: 'lines', type: 'text', required: true }] },
  behavior: { ...BASE_BEHAVIOR },
  sure_ui: ['table', 'form', 'buttons', 'composites', 'num'],
  cssClasses: {
    form: 'sure-form',
    table: 'sure-table',
    header: 'sure-table__header',
    row: 'sure-table__row',
    cell: 'sure-table__cell',
    total: 'sure-table--total',
    num: 'sure-num',
    actions: 'sure-row-actions',
    submit: 'btn-primary',
    cancel: 'btn-secondary',
    error: 'sure-table__error',
  },
  fixture: { input: { rows: [] }, expect: { pages: 1 } },
}

const SCHEMA = introspectSchemaFromDdl(`
  CREATE TABLE journal_lines (
    id BIGINT PRIMARY KEY,
    account_code VARCHAR(32),
    debit BIGINT,
    credit BIGINT
  );
`)

interface ParseResult {
  ok: boolean
  minor?: bigint
  error?: string
}

interface Totals {
  debitMinor: bigint
  creditMinor: bigint
  differenceMinor: bigint
  decimals: number
  debit: string
  credit: string
  difference: string
  balanced: boolean
  valid: boolean
  errors: string[]
}

interface SplitModule {
  decimalsForCurrency: (currency?: string | null) => number
  resolveDecimals: (options?: Record<string, unknown>) => { ok: boolean; decimals?: number; error?: string }
  parseDecimalToMinor: (value: unknown, decimals: number) => ParseResult
  formatMinor: (minor: bigint, decimals: number) => string
  splitTotals: (lines: Array<Record<string, unknown>>, options?: Record<string, unknown>) => Totals
  isBalanced: (lines: Array<Record<string, unknown>>, options?: Record<string, unknown>) => boolean
}

function generatedSource(): string {
  return generateClientComponent(SCHEMA, {
    tier: 'prototype',
    component: SPLIT_LINE_EDITOR.name,
    exportName: 'Renderer',
    componentDefinition: SPLIT_LINE_EDITOR,
  }).module
}

async function loadGenerated(): Promise<SplitModule> {
  const source = generatedSource()
  const dir = mkdtempSync(joinPath(tmpdir(), 'sure-factor-split-'))
  const src = joinPath(dir, 'split.ts')
  try {
    writeFileSync(src, source)
    const spawnSync = require('node:child_process').spawnSync as typeof import('node:child_process').spawnSync
    const tsc = new URL('../node_modules/.bin/tsc', import.meta.url).pathname
    const res = spawnSync(tsc, [
      '--outDir', dir,
      '--skipLibCheck',
      '--target', 'es2022',
      '--module', 'esnext',
      '--lib', 'es2022,dom',
      '--strict',
      src,
    ], { encoding: 'utf-8' })
    const log = `${res.stdout ?? ''}${res.stderr ?? ''}`
    if (res.status !== 0) {
      throw new Error(`tsc rejected the emitted split-line-editor module:\n${log.split('\n').slice(0, 6).join('\n')}`)
    }
    const compiled = joinPath(dir, 'split.mjs')
    writeFileSync(compiled, readFileSync(joinPath(dir, 'split.js'), 'utf8'))
    return (await import(pathToFileURL(compiled).href)) as SplitModule
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('generated split-line-editor: exact BigInt decimal parsing', () => {
  it('emits exact decimal parsing, not IEEE-754 float math', () => {
    const source = generatedSource()
    expect(source).toContain('parseDecimalToMinor')
    expect(source).toContain('BigInt(digits)')
    expect(source).not.toContain('toCents')
    expect(source).not.toContain('Math.round(Number(')
    expect(source).not.toContain('.toFixed(')
  })

  it('parses 1.005 exactly at three decimals and rejects over-precision at two', async () => {
    const mod = await loadGenerated()
    expect(mod.parseDecimalToMinor('1.005', 3)).toEqual({ ok: true, minor: 1005n })
    const rejected = mod.parseDecimalToMinor('1.005', 2)
    expect(rejected.ok).toBe(false)
    expect(rejected.error).toContain('more than 2 decimal places')

    // The review's balanced pair works exactly in a three-decimal currency.
    const lines = [
      { accountCode: '1000', debit: '1.005', credit: '' },
      { accountCode: '4000', debit: '', credit: '2.01' },
    ]
    const totals = mod.splitTotals(lines, { currency: 'KWD' })
    expect(totals.valid).toBe(true)
    expect(totals.debitMinor).toBe(1005n)
    expect(totals.creditMinor).toBe(2010n)
    // Two 1.005 lines balance 2.01 exactly.
    const paired = mod.splitTotals([
      { accountCode: '1000', debit: '1.005', credit: '' },
      { accountCode: '1000', debit: '1.005', credit: '' },
      { accountCode: '4000', debit: '', credit: '2.01' },
    ], { currency: 'KWD' })
    expect(paired.balanced).toBe(true)
    expect(paired.difference).toBe('0.000')
  })

  it('uses 3-decimal currency scales (KWD/BHD) and rejects false balance', async () => {
    const mod = await loadGenerated()
    expect(mod.decimalsForCurrency('USD')).toBe(2)
    expect(mod.decimalsForCurrency('KWD')).toBe(3)
    expect(mod.decimalsForCurrency('BHD')).toBe(3)
    expect(mod.decimalsForCurrency('JPY')).toBe(0)
    expect(mod.decimalsForCurrency('CLF')).toBe(4)

    // 0.001 vs 0.002 are distinct at 3 decimals; the old *100 math rounded
    // both to zero and falsely reported "Balanced".
    const unequal = mod.splitTotals([
      { accountCode: '1000', debit: '0.001', credit: '' },
      { accountCode: '4000', debit: '', credit: '0.002' },
    ], { currency: 'KWD' })
    expect(unequal.valid).toBe(true)
    expect(unequal.balanced).toBe(false)
    expect(unequal.difference).toBe('-0.001')

    const equal = mod.splitTotals([
      { accountCode: '1000', debit: '0.001', credit: '' },
      { accountCode: '1000', debit: '0.002', credit: '' },
      { accountCode: '4000', debit: '', credit: '0.003' },
    ], { currency: 'BHD' })
    expect(equal.balanced).toBe(true)
    expect(equal.debitMinor).toBe(3n)
    expect(equal.creditMinor).toBe(3n)
  })

  it('supports fractional thirds only where the scale allows them', async () => {
    const mod = await loadGenerated()
    expect(mod.parseDecimalToMinor('0.333', 3)).toEqual({ ok: true, minor: 333n })
    expect(mod.parseDecimalToMinor('0.333', 2).ok).toBe(false)
    const thirds = mod.splitTotals([
      { accountCode: '1000', debit: '0.111', credit: '' },
      { accountCode: '1000', debit: '0.222', credit: '' },
      { accountCode: '4000', debit: '', credit: '0.333' },
    ], { currency: 'KWD' })
    expect(thirds.balanced).toBe(true)
    expect(thirds.debit).toBe('0.333')
    expect(thirds.credit).toBe('0.333')
  })

  it('keeps exact sums above Number.MAX_SAFE_INTEGER', async () => {
    const mod = await loadGenerated()
    const big = mod.parseDecimalToMinor('9007199254740993.45', 2)
    expect(big).toEqual({ ok: true, minor: 900719925474099345n })
    const totals = mod.splitTotals([
      { accountCode: '1000', debit: '9007199254740993.45', credit: '' },
      { accountCode: '1000', debit: '9007199254740992.55', credit: '' },
      { accountCode: '4000', debit: '', credit: '18014398509481986.00' },
    ])
    expect(totals.valid).toBe(true)
    expect(totals.debitMinor).toBe(1801439850948198600n)
    expect(totals.debit).toBe('18014398509481986.00')
    expect(totals.balanced).toBe(true)
  })

  it('handles signs, whitespace, leading/trailing decimals and exact trailing zeros', async () => {
    const mod = await loadGenerated()
    expect(mod.parseDecimalToMinor('  +1.2  ', 2)).toEqual({ ok: true, minor: 120n })
    expect(mod.parseDecimalToMinor('.5', 2)).toEqual({ ok: true, minor: 50n })
    expect(mod.parseDecimalToMinor('5.', 2)).toEqual({ ok: true, minor: 500n })
    expect(mod.parseDecimalToMinor('-0.05', 2)).toEqual({ ok: true, minor: -5n })
    expect(mod.parseDecimalToMinor('', 2)).toEqual({ ok: true, minor: 0n })
    expect(mod.parseDecimalToMinor('   ', 2)).toEqual({ ok: true, minor: 0n })
    expect(mod.parseDecimalToMinor('1,234.56', 2)).toEqual({ ok: true, minor: 123456n })
    expect(mod.parseDecimalToMinor('1.230', 2)).toEqual({ ok: true, minor: 123n })
    expect(mod.formatMinor(-5n, 2)).toBe('-0.05')
    expect(mod.formatMinor(1005n, 3)).toBe('1.005')
    expect(mod.formatMinor(1234n, 0)).toBe('1234')
  })

  it('rejects malformed amounts deterministically and fails closed', async () => {
    const mod = await loadGenerated()
    const bad = ['100abc', '1e3', '1.2.3', '1,00', '--1', '.', '+', 'NaN', 'Infinity', '1 000', '1,23.45']
    for (const value of bad) {
      const result = mod.parseDecimalToMinor(value, 2)
      expect(result.ok, `${JSON.stringify(value)} must be rejected`).toBe(false)
      expect(result.error, `${JSON.stringify(value)} needs an error`).toBeTruthy()
    }
    expect(mod.parseDecimalToMinor(Number.NaN, 2).ok).toBe(false)
    expect(mod.parseDecimalToMinor(Number.POSITIVE_INFINITY, 2).ok).toBe(false)

    const totals = mod.splitTotals([
      { accountCode: '1000', debit: '100abc', credit: '' },
      { accountCode: '4000', debit: '', credit: '0' },
    ])
    expect(totals.valid).toBe(false)
    expect(totals.balanced).toBe(false)
    expect(totals.errors).toEqual(['Line 1 debit: invalid characters'])
    expect(mod.isBalanced([
      { accountCode: '1000', debit: '100abc', credit: '' },
      { accountCode: '4000', debit: '', credit: '0' },
    ])).toBe(false)
  })

  it('resolves decimals from currency, SCU or explicit decimals and rejects bad config', async () => {
    const mod = await loadGenerated()
    expect(mod.resolveDecimals({ currency: 'KWD' })).toEqual({ ok: true, decimals: 3 })
    expect(mod.resolveDecimals({ scu: 100 })).toEqual({ ok: true, decimals: 2 })
    expect(mod.resolveDecimals({ scu: '1000' })).toEqual({ ok: true, decimals: 3 })
    expect(mod.resolveDecimals({ scu: 1 })).toEqual({ ok: true, decimals: 0 })
    expect(mod.resolveDecimals({ decimals: 4 })).toEqual({ ok: true, decimals: 4 })
    expect(mod.resolveDecimals({ scu: 5 }).ok).toBe(false)
    expect(mod.resolveDecimals({ decimals: -1 }).ok).toBe(false)
    expect(mod.resolveDecimals({ decimals: 1.5 }).ok).toBe(false)

    const invalid = mod.splitTotals([{ accountCode: '1000', debit: '1', credit: '' }], { scu: 5 })
    expect(invalid.valid).toBe(false)
    expect(invalid.balanced).toBe(false)
    expect(() => mod.formatMinor(1n, -1)).toThrow()
  })

  it('emits opt-in exact rational fraction support without changing the default path', () => {
    const source = generatedSource()
    expect(source).toContain('allowRationals?: boolean')
    expect(source).toContain('allowRationals === true')
    expect(source).toContain('parseRationalValue')
    expect(source).toContain('splitRationalTotals')
    expect(source).toContain('difference.num === 0n')
    expect(source).toContain('roundRationalToMinor')
  })

  it('sums exact rational fractions only when allowRationals is true', async () => {
    const mod = await loadGenerated()

    const thirds = mod.splitTotals([
      { accountCode: '1000', debit: '1/3', credit: '' },
      { accountCode: '1000', debit: '1/3', credit: '' },
      { accountCode: '1000', debit: '1/3', credit: '' },
      { accountCode: '4000', debit: '', credit: '1.00' },
    ], { currency: 'USD', allowRationals: true })
    expect(thirds.valid).toBe(true)
    expect(thirds.balanced).toBe(true)
    expect(thirds.debit).toBe('1.00')
    expect(thirds.credit).toBe('1.00')
    expect(thirds.difference).toBe('0.00')
    expect(thirds.debitMinor).toBe(100n)
    expect(thirds.creditMinor).toBe(100n)
    expect(thirds.differenceMinor).toBe(0n)

    const unbalanced = mod.splitTotals([
      { accountCode: '1000', debit: '1/3', credit: '' },
      { accountCode: '4000', debit: '', credit: '2/3' },
    ], { currency: 'USD', allowRationals: true })
    expect(unbalanced.valid).toBe(true)
    expect(unbalanced.balanced).toBe(false)
    expect(unbalanced.debit).toBe('0.33')
    expect(unbalanced.credit).toBe('0.67')
    expect(unbalanced.difference).toBe('-0.33')

    // Exact half-away-from-zero rounding, and no negative zero on display.
    const halves = mod.splitTotals([
      { accountCode: '1000', debit: '1/200', credit: '' },
      { accountCode: '4000', debit: '', credit: '0' },
    ], { currency: 'USD', allowRationals: true })
    expect(halves.debit).toBe('0.01')
    const tiny = mod.splitTotals([
      { accountCode: '1000', debit: '', credit: '1/250' },
      { accountCode: '4000', debit: '0', credit: '' },
    ], { currency: 'USD', allowRationals: true })
    expect(tiny.difference).toBe('0.00')
    expect(tiny.difference).not.toBe('-0.00')

    // Zero denominators, negative fractions and malformed fractions fail closed.
    const bad = [
      '1/0', '-1/3', '1/-3', '1/2/3', '/3', '1/', '1.5/2', '1/2.0',
      '1 / 3', 'abc/2', '1/2abc', '+' + '9'.repeat(129) + '/1', '1/' + '1'.repeat(129),
    ]
    for (const value of bad) {
      const totals = mod.splitTotals([
        { accountCode: '1000', debit: value, credit: '' },
        { accountCode: '4000', debit: '', credit: '0' },
      ], { currency: 'USD', allowRationals: true })
      expect(totals.valid, `${JSON.stringify(value)} must be rejected`).toBe(false)
      expect(totals.balanced, `${JSON.stringify(value)} must not balance`).toBe(false)
      expect(totals.errors.length, `${JSON.stringify(value)} needs an error`).toBeGreaterThan(0)
    }

    // The default remains strict decimal-only, whether the option is omitted or false.
    for (const options of [{ currency: 'USD' }, { currency: 'USD', allowRationals: false }]) {
      const defaulted = mod.splitTotals([
        { accountCode: '1000', debit: '1/3', credit: '' },
        { accountCode: '4000', debit: '', credit: '0' },
      ], options)
      expect(defaulted.valid).toBe(false)
      expect(defaulted.balanced).toBe(false)
      expect(defaulted.errors).toEqual(['Line 1 debit: invalid characters'])
    }
  })
})
