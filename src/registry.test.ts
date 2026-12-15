/**
 * The registry drift guard (design doc, sure-factor integration).
 *
 * catalog yamls declare `sure_ui: [blocks]` — the sure-ui families whose
 * styles their generated markup needs. Two drifts are possible and both are
 * caught here:
 *
 *   1. yaml → sure-ui: a declared block that sure-ui no longer exports (a
 *      family renamed or dropped upstream) fails against the live COMPONENTS
 *      export, not a hand-copied list.
 *   2. cssClasses → sure_ui: a yaml that starts using a family's classes
 *      (`sure-dialog__title`) without declaring the block (`dialog`) gets
 *      styled markup nobody ships styles for — the exact class of silent
 *      breakage the old vendored themes hid.
 *
 * The form/table templates' hardcoded classes are guarded too: those
 * templates submit with `btn-primary` and fall back to a `sure-form` wrapper
 * when the yaml declares no `form` class — so `buttons` is always required,
 * and `form` is required whenever cssClasses omits it.
 *
 * A report entry is a document part, not a form: the server template emits
 * document/table or figure markup for it, with no form wrapper or submit. The
 * published entries still declare `form`/`buttons`, so the declaration-level
 * coverage guards below stay in force for them too — these tests pin that
 * intent without weakening the check.
 *
 * Report entries declare the `document` and `figure` blocks, published in
 * sure-ui 0.3.6. The "declared block exists" check below runs against the
 * installed COMPONENTS export via `unpublishedBlocks`, so an unpublished block
 * fails loudly rather than being admitted by weakening the coverage guards.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { COMPONENTS } from '@shing.wong/sure-ui'
import { parseYaml } from './parse-yaml.js'
import { COMPONENT_FAMILIES, isDocumentPart, validateDocumentPart, unpublishedBlocks } from './catalog.js'
import type { CatalogComponent } from './types.js'

const DIR = new URL('../catalog/components/', import.meta.url)
const FILES = readdirSync(DIR).filter((f) => f.endsWith('.yaml'))

/** cssClasses value → the sure-ui family whose block must style it, or null
    for catalog-private classes (`preview-panel*`, bare modifiers like
    `active`) that no sure-ui family owns. Hyphenated family names
    (`sure-tree-table__*`) and shared-block aliases (`sure-panel` → regions,
    `sure-row-actions` → composites) resolve against the known block list. */
function familyOf(cssClass: string): string | null {
  const first = cssClass.split(/\s+/)[0]! // 'sure-markdown code' → 'sure-markdown'
  const alias: Array<[RegExp, string]> = [
    [/^sure-tree-table(?:\b|__|--)/, 'tree-table'],
    [/^sure-num(?:\b|__|--)/, 'num'],
    [/^sure-(?:row-actions|toggle|nav__)/, 'composites'],
    [/^visually-hidden$/, 'composites'],
    [/^sure-(?:toolbar|filters|note|panel|help)(?:\b|__|--)/, 'regions'],
    [/^sure-session(?:-|$)/, 'sessions'],
  ]
  for (const [pattern, fam] of alias) if (pattern.test(first)) return fam
  if (first.startsWith('sure-')) {
    const known = [...(COMPONENTS as readonly string[])]
      .filter((fam) => first === `sure-${fam}` || first.startsWith(`sure-${fam}__`) || first.startsWith(`sure-${fam}--`) || first.startsWith(`sure-${fam}-`))
      .sort((a, b) => b.length - a.length)
    if (known[0]) return known[0]
    const fam = first.slice(5).split(/[-_]/)[0]!
    return fam === 'session' ? 'sessions' : fam
  }
  if (first.startsWith('btn-')) return 'buttons'
  if (first.startsWith('msg-')) return 'sessions' // msg-* lives in the sessions block
  return null
}

function loadComponents(): CatalogComponent[] {
  return FILES.map((f) => parseYaml(readFileSync(new URL(f, DIR), 'utf-8')) as unknown as CatalogComponent)
}

describe('catalog registry: sure_ui declares what the markup needs', () => {
  const components = loadComponents()

  it('every yaml is present and declares sure_ui', () => {
    expect(components.length).toBeGreaterThan(10)
    const missing = components.filter((c) => !Array.isArray(c.sure_ui) || c.sure_ui.length === 0).map((c) => c.name)
    expect(missing, `yamls missing sure_ui: ${missing.join(', ')}`).toEqual([])
  })

  it('every declared block is a family sure-ui actually exports', () => {
    const known = new Set<string>(COMPONENTS)
    const bad = components.flatMap((c) => unpublishedBlocks(c, known))
    expect(bad, `blocks not in sure-ui COMPONENTS: ${bad.join(', ')}`).toEqual([])
  })

  it('every sure-ui family used by cssClasses is declared in sure_ui', () => {
    const drift: string[] = []
    for (const c of components) {
      const blocks = new Set(c.sure_ui ?? [])
      for (const value of Object.values(c.cssClasses ?? {})) {
        const fam = familyOf(value)
        if (fam && !blocks.has(fam)) drift.push(`${c.name}: cssClasses uses "${value}" → ${fam} not in sure_ui`)
      }
    }
    expect(drift, drift.join('\n')).toEqual([])
  })

  it("the template's hardcoded submit button is covered everywhere", () => {
    // Form/table templates emit class="btn-primary"; a yaml that forgets
    // `buttons` renders an unstyled submit.
    const missing = components.filter((c) => !(c.sure_ui ?? []).includes('buttons')).map((c) => c.name)
    expect(missing, `yamls whose submit button would be unstyled: ${missing.join(', ')}`).toEqual([])
  })

  it('the template\'s sure-form fallback wrapper is covered when cssClasses omits form', () => {
    // Form templates emit <form class="…sure-form"> when cssClasses has no
    // `form` key — that yaml must ship the form block to style its wrapper.
    const missing = components
      .filter((c) => !(c.cssClasses?.form) && !(c.sure_ui ?? []).includes('form'))
      .map((c) => c.name)
    expect(missing, `yamls whose form wrapper would be unstyled: ${missing.join(', ')}`).toEqual([])
  })
})

describe('catalog registry: report entries are document parts, not forms', () => {
  /** A report entry as sure-store/components will declare it: the two new
      published blocks (`document`/`figure`) plus the table and the template
      plumbing (`form`/`buttons`). */
  const KNOWN = new Set<string>(COMPONENTS)

  function reportEntry(overrides: Partial<CatalogComponent> = {}): CatalogComponent {
    return {
      name: 'document-table',
      family: 'data',
      data: { entity: 'invoices', projection: ['amount'], shape: 'rows' },
      guards: ['totals.grand_total == sum(rows.amount)'],
      sure_ui: ['table', 'form', 'buttons', 'document', 'figure'],
      cssClasses: { form: 'sure-table', row: 'sure-table__row' },
      ...overrides,
    }
  }

  /** The very same coverage condition the two guards above enforce — reused
      here to prove a report entry cannot slip past them. */
  function templateCoverageGaps(c: CatalogComponent): string[] {
    const gaps: string[] = []
    if (!(c.sure_ui ?? []).includes('buttons')) gaps.push('buttons')
    if (!c.cssClasses?.form && !(c.sure_ui ?? []).includes('form')) gaps.push('form')
    return gaps
  }

  it('recognises a report entry by its extension keys, with a valid family', () => {
    const c = reportEntry()
    expect(isDocumentPart(c)).toBe(true)
    expect(c.family && COMPONENT_FAMILIES.includes(c.family)).toBe(true)
    expect(validateDocumentPart(c)).toEqual([])
  })

  it('a report entry is not a form semantically — the form keys are template plumbing', () => {
    const c = reportEntry()
    // It has no form *parameters*, only the class/blocks the template needs.
    expect(c.parameters?.fields).toBeUndefined()
    expect(c.family).toBe('data')
    // ...and it still declares both template families, deliberately.
    expect(c.sure_ui).toContain('form')
    expect(c.sure_ui).toContain('buttons')
  })

  it('a report entry is NOT exempt from the template class-coverage guard', () => {
    expect(templateCoverageGaps(reportEntry())).toEqual([])
    const sloppy = reportEntry({ sure_ui: ['table'], cssClasses: { row: 'sure-table__row' } })
    expect(templateCoverageGaps(sloppy)).toEqual(['buttons', 'form'])
  })

  it('the installed sure-ui publishes the document and figure blocks', () => {
    expect(KNOWN.has('document')).toBe(true)
    expect(KNOWN.has('figure')).toBe(true)
  })

  it("a document part's declared blocks all exist in the installed sure-ui", () => {
    // reportEntry() declares document + figure alongside the template blocks.
    expect(unpublishedBlocks(reportEntry(), KNOWN)).toEqual([])
  })

  it('the check fires for an unknown or unpublished block', () => {
    const c = reportEntry({ sure_ui: ['table', 'document', 'figure', 'ghost-block'] })
    expect(unpublishedBlocks(c, KNOWN)).toEqual(['document-table: ghost-block'])
  })

  it('the check still fires when only the document/figure blocks are missing upstream', () => {
    // Guard against a regression where the installed sure-ui lags behind the
    // declarations: an older COMPONENTS set must be rejected, not excused.
    const older = new Set([...KNOWN].filter((b) => b !== 'document' && b !== 'figure'))
    expect(unpublishedBlocks(reportEntry(), older)).toEqual([
      'document-table: document',
      'document-table: figure',
    ])
  })

  it('any document part that lands in this catalog validates its extension keys', () => {
    const parts = loadComponents().filter(isDocumentPart)
    for (const c of parts) {
      expect(c.family && COMPONENT_FAMILIES.includes(c.family), `${c.name}: bad family`).toBe(true)
      expect(validateDocumentPart(c), `${c.name}: invalid extension keys`).toEqual([])
    }
  })
})
