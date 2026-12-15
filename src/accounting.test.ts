// SPDX-License-Identifier: MIT
// Accounting catalog types and the generic components contributed through
// sure-store/components (tree-table, split-line-editor, approval-banner).
import { describe, it, expect } from 'vitest'
import { writeFileSync, unlinkSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join as joinPath } from 'node:path'
import { createRequire } from 'node:module'
import { introspectSchemaFromDdl } from './introspect.js'
import type { ColumnInfo } from './introspect.js'
import { loadAllTypesSync, matchColumnToTypeSync } from './match.js'
import { generateForTier } from './generate.js'
import { generateClientComponent } from './generate-client.js'
import { isDocumentPart } from './catalog.js'
import { sanitize } from './sanitize.js'
import { COMPONENTS } from '@shing.wong/sure-ui'
import type { CatalogComponent } from './types.js'

const INSTALLED_BLOCKS = new Set<string>(COMPONENTS)
const SUPPORTS_ACCOUNTING_BLOCKS = INSTALLED_BLOCKS.has('tree-table') && INSTALLED_BLOCKS.has('num')
/** Older sure-ui releases do not know the opt-in accounting blocks; filter
 *  them out of the fixture definition so the shared template/renderer path can
 *  still be exercised across the declared compatibility range. */
function withInstalledBlocks(definition: CatalogComponent): CatalogComponent {
  return {
    ...definition,
    sure_ui: (definition.sure_ui ?? []).filter((block) => INSTALLED_BLOCKS.has(block)),
  }
}

const require = createRequire(import.meta.url)

const column = (columnName: string, dataType: string, maxLength: number | null = null): ColumnInfo => ({
  columnName,
  dataType,
  isNullable: true,
  maxLength,
  defaultValue: null,
  isPrimaryKey: false,
  foreignKey: null,
})

const ACCOUNTING_TYPES = ['money-minor', 'iso-currency', 'account-code', 'fiscal-period', 'journal-ref'] as const

describe('accounting catalog types', () => {
  it('ships all five accounting types with tiers and hints', () => {
    const types = loadAllTypesSync()
    for (const name of ACCOUNTING_TYPES) {
      const type = types.find((t) => t.name === name)
      expect(type, `missing catalog type ${name}`).toBeTruthy()
      expect(type!.description, `${name} description`).toBeTruthy()
      expect(type!.match?.sql, `${name} match.sql`).toBeTruthy()
      expect(Object.keys(type!.tiers ?? {}).sort()).toEqual(['production', 'prototype', 'vibe'])
      expect(type!.hints?.en?.placeholder, `${name} en placeholder`).toBeTruthy()
      expect(type!.sanitize?.output).toContain('htmlEscape')
    }
  })

  it('matches integer minor-unit money columns without stealing credit cards', () => {
    const types = loadAllTypesSync()
    for (const col of [
      column('amount_minor', 'bigint'),
      column('debit', 'integer'),
      column('balance_minor', 'BIGINT'),
      column('total', 'bigint'),
    ]) {
      expect(matchColumnToTypeSync(col, types, 'production')!.type.name, `${col.columnName}`).toBe('money-minor')
    }
    expect(matchColumnToTypeSync(column('credit_card', 'varchar', 19), types, 'production')!.type.name).toBe('credit-card')
    expect(matchColumnToTypeSync(column('amount', 'numeric(12,2)'), types, 'production')!.type.name).not.toBe('money-minor')
  })

  it('matches ISO currency, account code, fiscal period and journal reference columns', () => {
    const types = loadAllTypesSync()
    expect(matchColumnToTypeSync(column('currency_code', 'varchar', 3), types, 'production')!.type.name).toBe('iso-currency')
    expect(matchColumnToTypeSync(column('base_currency', 'varchar', 3), types, 'production')!.type.name).toBe('iso-currency')
    expect(matchColumnToTypeSync(column('account_code', 'varchar', 32), types, 'production')!.type.name).toBe('account-code')
    expect(matchColumnToTypeSync(column('gl_account', 'varchar', 32), types, 'production')!.type.name).toBe('account-code')
    expect(matchColumnToTypeSync(column('fiscal_period', 'varchar', 7), types, 'production')!.type.name).toBe('fiscal-period')
    expect(matchColumnToTypeSync(column('period', 'varchar', 7), types, 'production')!.type.name).toBe('fiscal-period')
    expect(matchColumnToTypeSync(column('period_start', 'date'), types, 'production')!.type.name).toBe('date-iso')
    expect(matchColumnToTypeSync(column('journal_ref', 'varchar', 32), types, 'production')!.type.name).toBe('journal-ref')
    expect(matchColumnToTypeSync(column('journal_entry', 'varchar', 32), types, 'production')!.type.name).toBe('journal-ref')
  })

  it('sanitises accounting inputs through their declared recipes', () => {
    const types = loadAllTypesSync()
    const recipe = (name: string): string[] => types.find((t) => t.name === name)!.tiers!.production!.sanitize
    expect(sanitize('  1200  ', recipe('money-minor'))).toBe('1200')
    expect(sanitize(' -1200 ', recipe('money-minor'))).toBe('-1200')
    expect(sanitize('  usd ', recipe('iso-currency'))).toBe('USD')
    expect(sanitize(' 1000-01 ', recipe('account-code'))).toBe('1000-01')
    expect(sanitize(' 2026-q1 ', recipe('fiscal-period'))).toBe('2026-Q1')
    expect(sanitize(' je-2031-000123 ', recipe('journal-ref'))).toBe('JE-2031-000123')
  })
})

const BASE_BEHAVIOR = {
  notificationModes: [] as string[],
  audio: { errorBell: false, successChime: false },
  voiceHelp: false,
  autoFocus: false,
  confirmBeforeCancel: false,
}

const TREE_TABLE: CatalogComponent = {
  name: 'tree-table',
  description: 'Hierarchical tree table',
  tier: 'prototype',
  parameters: { fields: [{ name: 'rows', type: 'text', required: true }] },
  behavior: { ...BASE_BEHAVIOR },
  sure_ui: ['tree-table', 'num', 'form', 'buttons'],
  cssClasses: {
    form: 'sure-tree-table',
    table: 'sure-tree-table',
    header: 'sure-tree-table__header',
    row: 'sure-tree-table__row',
    group: 'sure-tree-table__row--group',
    cell: 'sure-tree-table__cell',
    node: 'sure-tree-table__node',
    toggle: 'sure-tree-table__toggle',
    chevron: 'sure-tree-table__chevron',
    label: 'sure-tree-table__label',
    meta: 'sure-tree-table__meta',
    empty: 'sure-tree-table__empty',
    num: 'sure-num',
  },
  fixture: { input: { rows: [] }, expect: { pages: 1 } },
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

const APPROVAL_BANNER: CatalogComponent = {
  name: 'approval-banner',
  description: 'Approval decision banner',
  tier: 'prototype',
  parameters: { fields: [{ name: 'title', type: 'text', required: true }] },
  behavior: { ...BASE_BEHAVIOR },
  sure_ui: ['regions', 'form', 'buttons'],
  cssClasses: {
    form: 'sure-form',
    root: 'sure-panel',
    title: 'sure-form__title',
    message: 'sure-note',
    actions: 'sure-form__actions',
    approve: 'btn-primary',
    reject: 'btn-secondary',
  },
  fixture: { input: { rows: [] }, expect: { pages: 1 } },
}

const GENERIC = [TREE_TABLE, SPLIT_LINE_EDITOR, APPROVAL_BANNER] as const

const SCHEMA = introspectSchemaFromDdl(`
  CREATE TABLE journal_lines (
    id BIGINT PRIMARY KEY,
    account_code VARCHAR(32),
    balance_minor BIGINT,
    debit BIGINT,
    credit BIGINT
  );
`)

function compilesAsModule(source: string): { ok: true } | { ok: false; message: string } {
  const dir = mkdtempSync(joinPath(tmpdir(), 'sure-factor-generic-'))
  const src = joinPath(dir, 'mod.ts')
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
    return res.status === 0 ? { ok: true } : { ok: false, message: log.split('\n').slice(0, 6).join('\n') }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('generic catalog components: sure-factor wiring', () => {
  it('a fixture alone does not make a component a document part', () => {
    for (const component of GENERIC) expect(isDocumentPart(component)).toBe(false)
  })

  it('generates server templates and composed sure-ui styles', () => {
    const tree = generateForTier(SCHEMA, {
      tier: 'prototype', component: 'tree-table', componentDefinition: withInstalledBlocks(TREE_TABLE), tableName: 'journal_lines',
    })
    expect(tree.template).toContain('<table class="sure-tree-table"')
    expect(tree.template).toContain('data-component="tree-table"')
    expect(tree.template).toContain('sure-tree-table__node')
    expect(tree.template).toContain('sure-tree-table__toggle')
    expect(tree.styles).toContain('.btn-primary')
    if (SUPPORTS_ACCOUNTING_BLOCKS) {
      expect(tree.styles).toContain('.sure-tree-table')
      expect(tree.styles).toContain('.sure-num')
    }

    const split = generateForTier(SCHEMA, {
      tier: 'prototype', component: 'split-line-editor', componentDefinition: withInstalledBlocks(SPLIT_LINE_EDITOR), tableName: 'journal_lines',
    })
    expect(split.template).toContain('data-component="split-line-editor"')
    expect(split.template).toContain('<table class="sure-table"')
    expect(split.template).toContain('btn-primary')
    expect(split.template).toContain('sure-row-actions')
    expect(split.styles).toContain('.sure-table')
    if (SUPPORTS_ACCOUNTING_BLOCKS) expect(split.styles).toContain('.sure-num')

    const banner = generateForTier(SCHEMA, {
      tier: 'prototype', component: 'approval-banner', componentDefinition: withInstalledBlocks(APPROVAL_BANNER), tableName: 'journal_lines',
    })
    expect(banner.template).toContain('data-component="approval-banner"')
    expect(banner.template).toContain('class="sure-panel"')
    expect(banner.template).toContain('class="sure-form__title"')
    expect(banner.template).toContain('btn-primary')
    expect(banner.styles).toContain('.sure-panel')
    expect(banner.styles).toContain('.sure-note')
  })

  it('emits dependency-free client renderers that compile', () => {
    const expectations: Array<[typeof GENERIC[number], RegExp, string]> = [
      [TREE_TABLE, /export function renderTreeTable\(/, 'sure-tree-table__node'],
      [SPLIT_LINE_EDITOR, /export function renderSplitLineEditor\(/, 'sure-num'],
      [APPROVAL_BANNER, /export function renderApprovalBanner\(/, 'sure-panel'],
    ]
    for (const [definition, fn, cls] of expectations) {
      const out = generateClientComponent(SCHEMA, {
        tier: 'prototype',
        component: definition.name,
        exportName: 'Renderer',
        componentDefinition: definition,
      })
      expect(out.module, `${definition.name} renderer`).toMatch(fn)
      expect(out.module, `${definition.name} missing class ${cls}`).toContain(cls)
      expect(out.module, `${definition.name} traceability`).toContain(`catalog/${definition.name}.yaml`)
      expect(out.module, `${definition.name} HTML sink`).not.toContain('.innerHTML')
      expect(out.module, `${definition.name} framework`).not.toMatch(/from ['"](?:react|vue|htmx|svelte|angular)/)
      const compiled = compilesAsModule(out.module)
      expect(compiled.ok, `${definition.name} failed to compile: ${!compiled.ok ? compiled.message : ''}`).toBe(true)
    }
  })

  it('wires the shipped sure-store entries through componentDefinition', async () => {
    const { readFileSync, existsSync } = await import('node:fs')
    const storeDir = new URL('../../sure-store/components/', import.meta.url)
    if (!existsSync(storeDir)) return
    const { parseYaml } = await import('./parse-yaml.js')
    for (const definition of GENERIC) {
      const file = new URL(`${definition.name}.yaml`, storeDir)
      if (!existsSync(file)) continue
      const parsed = parseYaml(readFileSync(file, 'utf8')) as unknown as CatalogComponent
      expect(parsed.name).toBe(definition.name)
      expect(isDocumentPart(parsed), `${definition.name} must remain a generic component`).toBe(false)
      const out = generateClientComponent(SCHEMA, {
        tier: 'prototype',
        component: parsed.name,
        exportName: 'Renderer',
        componentDefinition: parsed,
      })
      expect(compilesAsModule(out.module).ok, `${parsed.name} shipped YAML did not compile`).toBe(true)
    }
  })
})
