// SPDX-License-Identifier: MIT
/**
 * Client-target generation.
 *
 * `generateForTier` emits a server stack: Handlebars, htmx, express. The
 * management console is a client-side SPA and consumes none of that — it needs
 * DOM-building code. This module emits a self-contained ES module that renders
 * a FormSpec into real elements, so the generated class names stay tied to the
 * `cssClasses` contract in `catalog/components/*.yaml`.
 *
 * Deliberately framework-free: no React, no runtime dependency. The output is
 * an `h()`-based renderer plus a typed spec contract the caller fills from its
 * own server.
 */
import { existsSync, readFileSync } from 'fs'
import type { SchemaInfo, ColumnInfo } from './introspect.js'
import type { CatalogType, CatalogComponent, FieldOverrides } from './types.js'
import type { HostAddressErrorCode, HostAddressOptions } from './host-address.js'
import { HOST_ADDRESS_ERROR_DEFAULTS } from './host-address.js'
import { HOST_ADDRESS_RUNTIME_SOURCE } from './host-address-runtime-source.js'
import { matchColumnToTypeSync, loadAllTypesSync } from './match.js'
import { parseYaml } from './parse-yaml.js'
import { sanitizeStepList, uniqueKey } from './generate-internal.js'
import { GenerationConfig, parseColumnComment } from './field-config.js'
import type { GenerationTier } from './generate.js'

export interface ClientGenerateOptions {
  tier: GenerationTier
  component: string
  /** Component export name, e.g. `UserCreateForm`. */
  exportName: string
  /** Locale for catalog error hints; unsupported/omitted values fall back to "en". */
  locale?: string
  /** Explicit catalog type selection keyed by "table.column". */
  catalogTypeOverrides?: Record<string, string>
  /** Per-field overrides keyed by "table.column". */
  fieldOverrides?: Record<string, FieldOverrides>
  /**
   * A caller-supplied catalog definition (for example a shared entry from
   * sure-store/components). When absent, `component` is loaded from this
   * package's built-in catalog.
   */
  componentDefinition?: CatalogComponent
}

export interface ClientFieldSpec {
  name: string
  label: string
  help: string
  /** Section the field belongs to, when the schema declares one. */
  group?: string | null
  required: boolean
  control: 'text' | 'password' | 'select' | 'textarea'
  /** HTML input type, derived from the column's SQL type and catalog type. */
  inputType: 'text' | 'email' | 'number' | 'date' | 'password' | 'tel'
  type: string
  options?: string[]
  readOnly: boolean
  secret: boolean
  json: boolean
  validation: { regex: string | null; minLength: number | null; maxLength: number | null }
  hints: {
    placeholder?: string
    help?: string
    error?: {
      required?: string
      format?: string
      tooShort?: string
      tooLong?: string
      codes?: Partial<Record<HostAddressErrorCode, string>>
    }
  }
  inputMode?: 'decimal' | 'numeric' | 'search' | 'text'
  autocapitalize?: 'none' | 'sentences' | 'words' | 'characters'
  autocomplete?: string
  spellcheck?: 'true' | 'false'
  hostAddress?: HostAddressOptions
  sanitize: string[]
  source: { table: string; column: string } | null
}

export interface ClientComponentOutput {
  /** The ES module source. Parses and runs with no dependencies. */
  module: string
  /** The field specs, so a server can serialise them straight to the client. */
  fields: ClientFieldSpec[]
  cssClasses: Record<string, string>
}

function loadComponent(name: string): CatalogComponent | null {
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) return null
  try {
    const text = readFileSync(new URL(`../catalog/components/${name}.yaml`, import.meta.url), 'utf-8')
    return parseYaml(text) as unknown as CatalogComponent
  } catch {
    return null
  }
}

function inputTypeForColumn(col: ColumnInfo, type: CatalogType): ClientFieldSpec['inputType'] {
  if (type.name === 'host-address') return 'text'
  if (type.name === 'password') return 'password'
  if (type.name === 'email') return 'email'
  // Phone numbers are text input with a tel keyboard, never a spinner.
  if (type.name === 'us-phone' || type.name === 'intl-phone') return 'tel'

  const dt = col.dataType.toLowerCase()
  if (dt === 'date') return 'date'
  // Precision-qualified spellings (`NUMERIC(12,2)`) reach here unchanged, so
  // match the family rather than an exact list.
  if (/^(?:integer|bigint|smallint|tinyint|serial|bigserial|numeric|decimal|real|double)\b/.test(dt)) return 'number'
  return 'text'
}

function controlFor(col: ColumnInfo, type: CatalogType): ClientFieldSpec['control'] {
  if (type.name === 'host-address') return 'text'
  if (type.name === 'password') return 'password'
  if (/^(jsonb?|json)$/i.test(col.dataType)) return 'textarea'
  // A CHECK (x IN (…)) constraint is an enumeration: render a select.
  if (col.enumValues && col.enumValues.length > 0) return 'select'
  return 'text'
}

/**
 * Derive the field specs the client renderer consumes. Keyed by table+column
 * for the same reason as the server target: a bare column name collides across
 * tables and silently drops validation.
 */
export function buildClientFields(
  schema: SchemaInfo,
  options: ClientGenerateOptions,
  component: CatalogComponent,
): ClientFieldSpec[] {
  const allTypes = loadAllTypesSync()
  const config = new GenerationConfig(schema, options, allTypes)
  const seen = new Map<string, string[]>()
  const out: ClientFieldSpec[] = []

  for (const table of schema.tables) {
    for (const column of table.columns) {
      const type = config.resolveType(
        table.tableName,
        column,
        () => matchColumnToTypeSync(column, allTypes, options.tier)?.type ?? null,
      )
      if (!type) continue
      const tierConfig = type.tiers?.[options.tier]
      if (!tierConfig) continue

      const key = uniqueKey(seen, table.tableName, column.columnName)
      const resolved = config.resolveField(table.tableName, column, type)
      const validation = type.validation ?? {}
      const fromComment = parseColumnComment(column.comment)
      const ui = type.ui ?? {}
      const spec: ClientFieldSpec = {
        name: key,
        // A column comment is the DDL's own words for the field; fall back to
        // the mechanical snake_case → Sentence case derivation.
        label: fromComment.label ?? column.columnName.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()),
        group: column.group ?? null,
        control: controlFor(column, type),
        inputType: inputTypeForColumn(column, type),
        type: type.name,
        ...(column.enumValues && column.enumValues.length > 0 ? { options: [...column.enumValues] } : {}),
        required: !column.isNullable,
        readOnly: column.isPrimaryKey === true,
        secret: false,
        json: /^(jsonb?|json)$/i.test(column.dataType),
        validation: {
          regex: validation.regex ?? null,
          minLength: validation.minLength ?? null,
          maxLength: resolved.maxLength,
        },
        sanitize: sanitizeStepList(type.sanitize?.input),
        // Effective help is resolved once here (override > comment > preset);
        // the renderer never concatenates a second source with an em dash.
        help: resolved.help,
        hints: {
          placeholder: resolved.placeholder,
          help: resolved.help,
          error: resolved.hintsError ?? {},
        },
        ...(ui.inputMode === 'decimal' || ui.inputMode === 'numeric' || ui.inputMode === 'search' || ui.inputMode === 'text'
          ? { inputMode: ui.inputMode }
          : {}),
        ...(ui.autocapitalize === 'none' || ui.autocapitalize === 'sentences' || ui.autocapitalize === 'words' || ui.autocapitalize === 'characters'
          ? { autocapitalize: ui.autocapitalize }
          : {}),
        ...(typeof ui.autocomplete === 'string' ? { autocomplete: ui.autocomplete } : {}),
        ...(ui.spellcheck === 'true' || ui.spellcheck === 'false' ? { spellcheck: ui.spellcheck } : {}),
        ...(resolved.hostAddress !== undefined ? { hostAddress: resolved.hostAddress } : {}),
        source: { table: table.tableName, column: column.columnName },
      }
      seen.set(key, [column.columnName])
      out.push(spec)
    }
  }
  return out
}

/**
 * Emit the ES module. The renderer walks a FormSpec at runtime rather than
 * baking one form per call, so the same module serves every entity whose spec
 * arrives from the server.
 */
/** Catalog components that render a menu of caller-supplied items. */
function isMenuComponent(component: CatalogComponent): boolean {
  const params = (component as { parameters?: Record<string, unknown> }).parameters
  return component.name === 'horizontal-icon-menu' || (params !== undefined && 'items' in params)
}

/**
 * The menu module: a dependency-free renderer for a horizontal icon menu.
 *
 * Items come from the caller (id, icon or label, title, href, active), because a
 * menu is application chrome — there is no table to derive it from. Everything
 * else (classes, structure, active state) comes from the catalog entry.
 */
function renderMenuModule(component: CatalogComponent): string {
  const cc = component.cssClasses ?? {}
  const cls = (key: string, fallback: string): string => cc[key] ?? fallback
  const menuClass = cls('menu', 'sure-menu')
  const itemClass = cls('item', 'sure-menu__item')
  const activeClass = cls('active', 'active')
  const dividerClass = cls('divider', 'sure-menu__divider')
  const badgeClass = cls('badge', 'sure-menu__badge')
  const badgedClass = cls('badged', 'sure-menu__item--badged')

  return `// SPDX-License-Identifier: MIT
// Generated by sure-factor from catalog/${component.name}.yaml.
// Component: ${component.name} — menu renderer, no framework, no dependencies.
//
// Items are supplied by the application: a menu is chrome, not a table.

export interface MenuItem {
  /** Stable id, passed back to onSelect. */
  id: string
  /** Visible text. Used alone when no icon is given. */
  label: string
  /**
   * Optional icon, rendered instead of the label: an inline SVG (coloured by
   * currentColor, so it follows the theme) or a plain character.
   */
  icon?: string
  /** Tooltip and accessible name; defaults to the label. */
  title?: string
  /**
   * Display-only keybinding, such as \`Ctrl+Shift+A\`. It is shown in the
   * tooltip and the accessible name as \`<Description> (<Shortcut>)\`; it is
   * not parsed and it binds nothing.
   */
  shortcut?: string
  /** Renders an anchor instead of a button. */
  href?: string
  /** The current page. */
  active?: boolean
  /** A separator before this item. */
  dividerBefore?: boolean
  /**
   * Pin this item to the far end of the bar, away from the pages before it.
   * Use it for account-level actions (sign out) that belong at the edge.
   */
  align?: 'start' | 'end'
  /**
   * A count to show on the item — items waiting in an inbox, a queue needing a
   * decision. Zero, null and an empty string show nothing. The count is also
   * put into the accessible name, so it is announced rather than read as a
   * stray number.
   */
  badge?: string | number | null
}

export interface MenuOptions {
  items: MenuItem[]
  /** Alignment within the bar. Defaults to right, as a toolbar menu. */
  position?: 'left' | 'center' | 'right'
  /** Accessible name for the nav landmark. */
  label?: string
  onSelect?: (item: MenuItem, event: Event) => void
}

export const CSS_CLASSES = ${JSON.stringify(component.cssClasses ?? {}, null, 2)}

/**
 * Build the tooltip and accessible name for an item.
 *
 * The order is deliberate: description, then shortcut, then badge. A live
 * badge update therefore never hides the keybinding that explains the action.
 *   menuLabel('Copy')                       -> 'Copy'
 *   menuLabel('Copy', 'Ctrl+Shift+C')       -> 'Copy (Ctrl+Shift+C)'
 *   menuLabel('Copy', null, '3')            -> 'Copy (3 new)'
 *   menuLabel('Copy', 'Ctrl+Shift+C', '3')  -> 'Copy (Ctrl+Shift+C) (3 new)'
 */
export function menuLabel(base: string, shortcut?: string | null, badge?: string | null): string {
  const parts = [base]
  if (shortcut) parts.push(\`(\${shortcut})\`)
  if (badge) parts.push(\`(\${badge} new)\`)
  return parts.join(' ')
}

/** Locate an item by its stable id without re-rendering the bar. */
function findMenuItem(root: ParentNode, id: string): HTMLElement | undefined {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-item]')).find(
    (element) => element.dataset.item === id,
  )
}

/** The current badge text, if the item has one. */
function menuBadge(item: HTMLElement): string | null {
  const span = Array.from(item.children).find((child) =>
    child.classList.contains(${JSON.stringify(badgeClass)}),
  ) as HTMLElement | undefined
  return span?.textContent ?? null
}

/** Parse a caller-supplied inline SVG through an explicit allowlist, without an HTML sink. */
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'
const SVG_ALLOWED_TAGS = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'title', 'desc'])
const SVG_ALLOWED_ATTRIBUTES = new Set([
  'viewBox', 'preserveAspectRatio', 'width', 'height',
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'd', 'points', 'transform',
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-linecap',
  'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-miterlimit',
  'stroke-opacity', 'opacity', 'color', 'clip-rule', 'role', 'aria-hidden', 'aria-label',
])
function isUnsafeSvgAttributeValue(value: string): boolean {
  const withoutControls = value.replace(/[\\u0000-\\u001f\\u007f-\\u009f]+/g, '')
  if (/^\\s*(?:javascript|data|vbscript):/i.test(withoutControls)) return true
  const compact = withoutControls.replace(/\\s+/g, '').toLowerCase()
  return (
    compact.includes('javascript:') ||
    compact.includes('data:') ||
    compact.includes('vbscript:') ||
    compact.includes('url(') ||
    compact.includes('expression(') ||
    compact.includes('@import') ||
    compact.includes('..') ||
    compact.includes('%2e%2e')
  )
}
function parseSvgIcon(source: string): Element | null {
  if (!source.trim().startsWith('<svg')) return null
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml')
  const root = doc.documentElement
  if (!root || root.namespaceURI !== SVG_NAMESPACE || root.localName !== 'svg') return null
  for (const node of Array.from(root.querySelectorAll('*'))) {
    if (node.namespaceURI !== SVG_NAMESPACE || !SVG_ALLOWED_TAGS.has(node.localName)) {
      node.remove()
    }
  }
  for (const node of [root, ...Array.from(root.querySelectorAll('*'))]) {
    if (node.namespaceURI !== SVG_NAMESPACE || !SVG_ALLOWED_TAGS.has(node.localName)) continue
    for (const attr of Array.from(node.attributes)) {
      if (!SVG_ALLOWED_ATTRIBUTES.has(attr.name) || isUnsafeSvgAttributeValue(attr.value)) {
        node.removeAttribute(attr.name)
      }
    }
  }
  return document.importNode(root, true) as Element
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, unknown> = {},
  ...children: Array<string | Node>
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || value === null || value === false) continue
    if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value as EventListener)
      continue
    }
    if (key === 'class') el.className = String(value)
    else if (key === 'dataset') Object.assign(el.dataset, value as Record<string, string>)
    else if (key === 'style' && typeof value === 'object' && value !== null) Object.assign(el.style, value)
    else if (value === true) el.setAttribute(key, '')
    else el.setAttribute(key, String(value))
  }
  for (const child of children) el.append(typeof child === 'string' ? document.createTextNode(child) : child)
  return el
}

export function renderMenu(options: MenuOptions): HTMLElement {
  const justify = options.position === 'left' ? 'flex-start' : options.position === 'center' ? 'center' : 'flex-end'
  const nav = h('nav', {
    class: ${JSON.stringify(menuClass)},
    style: \`justify-content: \${justify}\`,
    'aria-label': options.label ?? 'Menu',
  })

  for (const item of options.items) {
    // An end-aligned item takes the auto margin itself; when a divider sits
    // before it, the divider carries the margin so the two travel together
    // instead of leaving the divider stranded with the pages on the left.
    const pinned = item.align === 'end'
    if (item.dividerBefore) {
      nav.appendChild(h('span', {
        class: ${JSON.stringify(dividerClass)},
        role: 'separator',
        'aria-orientation': 'vertical',
        ...(pinned ? { style: 'margin-inline-start:auto' } : {}),
      }))
    }
    // A badge is a count, not a label: zero and empty show nothing, so a
    // caller can pass a live number without deciding when to hide it.
    const badgeText = item.badge === undefined || item.badge === null || item.badge === '' || item.badge === 0 || item.badge === '0'
      ? null
      : String(item.badge)
    const baseLabel = item.title ?? item.label
    const shortcut = item.shortcut ? String(item.shortcut) : null
    const classes = [
      ${JSON.stringify(itemClass)},
      item.active ? ${JSON.stringify(activeClass)} : '',
      badgeText ? ${JSON.stringify(badgedClass)} : '',
    ].filter(Boolean).join(' ')
    const attrs = {
      class: classes,
      ...(pinned && !item.dividerBefore ? { style: 'margin-inline-start:auto' } : {}),
      title: menuLabel(baseLabel, shortcut, badgeText),
      // Kept so setMenuBadge and setMenuShortcut can rebuild the accessible
      // name without guessing what the description or keybinding were.
      'data-label': baseLabel,
      'data-shortcut': shortcut ?? undefined,
      'aria-label': menuLabel(baseLabel, shortcut, badgeText),
      'data-item': item.id,
      ...(item.active ? { 'aria-current': 'page' } : {}),
      ...(item.href ? { href: item.href } : { type: 'button' }),
    }
    const iconIsSvg = typeof item.icon === 'string' && item.icon.trim().startsWith('<svg')
    const label = item.icon ?? item.label
    const control = item.href
      ? h('a', attrs)
      : h('button', attrs)
    if (iconIsSvg) {
      // An inline SVG inherits the theme through currentColor — emoji do not,
      // which is why a coloured glyph looks wrong in a business toolbar. Parse
      // it as XML and strip active content instead of assigning innerHTML.
      const svg = parseSvgIcon(item.icon!)
      if (svg) {
        svg.setAttribute('aria-hidden', 'true')
        svg.setAttribute('focusable', 'false')
        svg.setAttribute('width', '1.15em')
        svg.setAttribute('height', '1.15em')
        svg.setAttribute('style', 'display:block')
        control.appendChild(svg)
      } else {
        control.textContent = item.label
      }
    } else {
      control.textContent = label
    }
    if (badgeText) {
      // aria-hidden: the count is in the item's accessible name, and reading
      // it twice is noise.
      control.appendChild(h('span', { class: ${JSON.stringify(badgeClass)}, 'aria-hidden': 'true' }, badgeText))
    }
    if (options.onSelect) {
      control.addEventListener('click', (event) => options.onSelect?.(item, event))
    }
    nav.appendChild(control)
  }

  return nav
}

/**
 * Set (or clear) an item's badge without re-rendering the bar.
 *
 * A count is live — someone reviews a submission while the page is open — and
 * rebuilding a menu to change one digit would drop focus and re-run handlers.
 * Pass null (or 0) to clear it.
 */
export function setMenuBadge(root: ParentNode, id: string, badge: string | number | null): void {
  const item = findMenuItem(root, id)
  if (!item) return

  const label = item.getAttribute('data-label') ?? item.getAttribute('aria-label') ?? ''
  const shortcut = item.getAttribute('data-shortcut')
  const text = badge === null || badge === '' || badge === 0 || badge === '0' ? '' : String(badge)
  const existing = Array.from(item.children).find((child) =>
    child.classList.contains(${JSON.stringify(badgeClass)}),
  ) as HTMLElement | undefined

  if (text === '') {
    existing?.remove()
    item.classList.remove(${JSON.stringify(badgedClass)})
    const name = menuLabel(label, shortcut, null)
    item.setAttribute('aria-label', name)
    item.setAttribute('title', name)
    return
  }

  const span = existing ?? h('span', { class: ${JSON.stringify(badgeClass)}, 'aria-hidden': 'true' })
  span.textContent = text
  if (!existing) item.appendChild(span)
  item.classList.add(${JSON.stringify(badgedClass)})
  const name = menuLabel(label, shortcut, text)
  item.setAttribute('aria-label', name)
  item.setAttribute('title', name)
}

/**
 * Set (or clear) an item's display-only shortcut without re-rendering the bar.
 *
 * Keybindings change while a page is open (a settings screen rebinds them), so
 * the label is rebuilt from data-label, the current badge and the new shortcut.
 * Pass null to clear it. This binds nothing: it only changes the tooltip and
 * the accessible name.
 */
export function setMenuShortcut(root: ParentNode, id: string, shortcut: string | null): void {
  const item = findMenuItem(root, id)
  if (!item) return

  const label = item.getAttribute('data-label') ?? item.getAttribute('aria-label') ?? ''
  const value = shortcut ? String(shortcut) : null
  if (value) item.setAttribute('data-shortcut', value)
  else item.removeAttribute('data-shortcut')
  const name = menuLabel(label, value, menuBadge(item))
  item.setAttribute('aria-label', name)
  item.setAttribute('title', name)
}

export default renderMenu
`
}

/** Generated standalone element factory shared by contributed generic controls. */
const GENERATED_H_SOURCE = `type HChild = Node | string | number | boolean | null | undefined | HChild[]
/** Minimal element factory. Children may be nodes, strings, numbers, or nested arrays. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Record<string, unknown> | null,
  ...children: HChild[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue
      if (key === 'class') el.className = String(value)
      else if (key === 'text' || key === 'textContent') el.textContent = String(value)
      else if (key === 'dataset' && value && typeof value === 'object') Object.assign(el.dataset, value as Record<string, string>)
      else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value as EventListener)
      else if (key === 'style' && typeof value === 'object' && value !== null) Object.assign(el.style, value as Record<string, string>)
      else if (key === 'value' && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) el.value = String(value)
      else if (key === 'checked' && el instanceof HTMLInputElement) el.checked = Boolean(value)
      else if (value === true) el.setAttribute(key, '')
      else el.setAttribute(key, String(value))
    }
  }
  const add = (child: HChild): void => {
    if (child === null || child === undefined || typeof child === 'boolean' || child === '') return
    if (Array.isArray(child)) { for (const c of child) add(c); return }
    el.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child)
  }
  for (const child of children) add(child)
  return el
}`

/** Hierarchical tree table for chart-of-accounts style rows. */
function renderTreeTableModule(component: CatalogComponent, fields: ClientFieldSpec[]): string {
  const cc = component.cssClasses ?? {}
  const cls = (key: string, fallback: string): string => cc[key] ?? fallback
  const names = {
    tree: cls('form', cls('table', 'sure-tree-table')),
    header: cls('header', cls('label', 'sure-tree-table__header')),
    cell: cls('cell', cls('field', 'sure-tree-table__cell')),
    row: cls('row', 'sure-tree-table__row'),
    group: cls('group', cls('rowGroup', 'sure-tree-table__row--group')),
    node: cls('node', 'sure-tree-table__node'),
    toggle: cls('toggle', 'sure-tree-table__toggle'),
    chevron: cls('chevron', 'sure-tree-table__chevron'),
    label: cls('label', 'sure-tree-table__label'),
    meta: cls('meta', 'sure-tree-table__meta'),
    empty: cls('empty', cls('error', 'sure-tree-table__empty')),
    num: cls('num', 'sure-num'),
  }
  const columns = fields.map((f) => ({
    name: f.name,
    label: f.label,
    numeric: f.type === 'money-minor' || /(?:amount|debit|credit|balance|total|subtotal|minor)/i.test(f.name),
    emptyText: '\u2014',
  }))
  return `// SPDX-License-Identifier: MIT
// Generated by sure-factor from catalog/${component.name}.yaml.
// Component: ${component.name} — hierarchical table renderer, no framework.
//
// Rows carry an id and parentId; nesting depth is derived from the tree, and
// toggle buttons expose aria-expanded with collapsed descendants hidden.

export interface TreeTableColumn {
  name: string
  label: string
  numeric?: boolean
  emptyText?: string
}

export interface TreeTableRow {
  id: string | number
  parentId?: string | number | null
  label?: string
  [key: string]: unknown
}

export interface TreeTableOptions {
  rows?: TreeTableRow[]
  columns?: TreeTableColumn[]
  idKey?: string
  parentKey?: string
  labelKey?: string
  emptyText?: string
  onRowClick?: (row: TreeTableRow) => void
  onToggle?: (id: string, collapsed: boolean) => void
}

const TREE_CLASS = ${JSON.stringify(names.tree)}
const TREE_HEADER = ${JSON.stringify(names.header)}
const TREE_CELL = ${JSON.stringify(names.cell)}
const TREE_ROW = ${JSON.stringify(names.row)}
const TREE_ROW_GROUP = ${JSON.stringify(names.group)}
const TREE_NODE = ${JSON.stringify(names.node)}
const TREE_TOGGLE = ${JSON.stringify(names.toggle)}
const TREE_CHEVRON = ${JSON.stringify(names.chevron)}
const TREE_LABEL = ${JSON.stringify(names.label)}
const TREE_EMPTY = ${JSON.stringify(names.empty)}
const NUM_CLASS = ${JSON.stringify(names.num)}

${GENERATED_H_SOURCE}

function appendCell(td: HTMLElement, value: unknown, emptyText: string): void {
  if (value === null || value === undefined || value === '') {
    td.appendChild(document.createTextNode(emptyText))
    return
  }
  if (typeof value === 'object' && 'nodeType' in (value as Node)) {
    td.appendChild(value as Node)
    return
  }
  td.appendChild(document.createTextNode(String(value)))
}

export function renderTreeTable(options: TreeTableOptions): HTMLElement {
  const columns = options.columns ?? GENERATED_COLUMNS
  const rows = options.rows ?? []
  if (rows.length === 0) {
    return h('p', { class: TREE_EMPTY, role: 'status' }, options.emptyText ?? 'No rows')
  }
  const idKey = options.idKey ?? 'id'
  const parentKey = options.parentKey ?? 'parentId'
  const labelKey = options.labelKey ?? 'label'
  const entries = rows.map((row, index) => ({ row, id: String(row[idKey] ?? index) }))
  const byId = new Map<string, TreeTableRow>()
  for (const entry of entries) byId.set(entry.id, entry.row)
  const byParent = new Map<string | null, Array<{ row: TreeTableRow; id: string }>>()
  for (const entry of entries) {
    const rawParent = entry.row[parentKey]
    const parent = rawParent === null || rawParent === undefined || rawParent === '' || !byId.has(String(rawParent))
      ? null
      : String(rawParent)
    const list = byParent.get(parent) ?? []
    list.push(entry)
    byParent.set(parent, list)
  }
  const ordered: Array<{ row: TreeTableRow; id: string; depth: number; hasChildren: boolean }> = []
  const visited = new Set<string>()
  const visit = (parent: string | null, depth: number): void => {
    for (const entry of byParent.get(parent) ?? []) {
      if (visited.has(entry.id)) continue
      visited.add(entry.id)
      const kids = byParent.get(entry.id) ?? []
      ordered.push({ row: entry.row, id: entry.id, depth, hasChildren: kids.length > 0 })
      visit(entry.id, depth + 1)
    }
  }
  visit(null, 0)
  for (const entry of entries) {
    if (!visited.has(entry.id)) ordered.push({ row: entry.row, id: entry.id, depth: 0, hasChildren: false })
  }
  const parentOf = new Map<string, string>()
  const stack: Array<{ id: string; depth: number }> = []
  for (const item of ordered) {
    while (stack.length > 0 && stack[stack.length - 1]!.depth >= item.depth) stack.pop()
    const parent = stack[stack.length - 1]
    if (parent) parentOf.set(item.id, parent.id)
    stack.push({ id: item.id, depth: item.depth })
  }
  const collapsed = new Set<string>()
  const rowElements = new Map<string, HTMLElement>()
  const updateHidden = (): void => {
    for (const item of ordered) {
      let ancestor = parentOf.get(item.id)
      let hidden = false
      while (ancestor !== undefined) {
        if (collapsed.has(ancestor)) { hidden = true; break }
        ancestor = parentOf.get(ancestor)
      }
      const el = rowElements.get(item.id)
      if (el) el.hidden = hidden
    }
  }
  const firstColumn = columns[0] ?? { name: 'label', label: 'Label' }
  const thead = h('thead', null, h('tr', null, ...columns.map((column) =>
    h('th', { class: TREE_HEADER, scope: 'col' }, column.label),
  )))
  const tbody = h('tbody')
  for (const item of ordered) {
    const row = item.row
    const rowEl = h('tr', {
      class: TREE_ROW + (item.hasChildren ? ' ' + TREE_ROW_GROUP : ''),
      onclick: options.onRowClick ? () => options.onRowClick?.(row) : undefined,
    })
    const firstCell = h('td', { class: TREE_CELL })
    const node = h('div', {
      class: TREE_NODE,
      style: { paddingInlineStart: String(1 + item.depth * 1.25) + 'rem' },
    })
    if (item.hasChildren) {
      const toggle = h('button', {
        type: 'button',
        class: TREE_TOGGLE,
        'aria-expanded': 'true',
        'aria-label': 'Toggle',
        onclick: (event: Event) => {
          event.stopPropagation()
          const nowCollapsed = !collapsed.has(item.id)
          if (nowCollapsed) collapsed.add(item.id)
          else collapsed.delete(item.id)
          toggle.setAttribute('aria-expanded', nowCollapsed ? 'false' : 'true')
          updateHidden()
          options.onToggle?.(item.id, nowCollapsed)
        },
      }, h('span', { class: TREE_CHEVRON, 'aria-hidden': 'true' }, '\\u25b8'))
      node.appendChild(toggle)
    } else {
      node.appendChild(h('span', { class: TREE_TOGGLE, 'aria-hidden': 'true' }))
    }
    const labelRaw = row[labelKey] ?? row[firstColumn.name]
    node.appendChild(h('span', { class: TREE_LABEL }, labelRaw === null || labelRaw === undefined ? '' : String(labelRaw)))
    firstCell.appendChild(node)
    rowEl.appendChild(firstCell)
    for (const column of columns.slice(1)) {
      const cell = h('td', { class: TREE_CELL + (column.numeric ? ' ' + NUM_CLASS : '') })
      appendCell(cell, row[column.name], column.emptyText ?? '\\u2014')
      rowEl.appendChild(cell)
    }
    rowElements.set(item.id, rowEl)
    tbody.appendChild(rowEl)
  }
  return h('table', { class: TREE_CLASS }, thead, tbody)
}

/** The columns this module was generated for. */
export const GENERATED_COLUMNS: TreeTableColumn[] = ${JSON.stringify(columns, null, 2)}

export const GENERATED_FIELDS = ${JSON.stringify(fields, null, 2)}

export const CSS_CLASSES = ${JSON.stringify({ ...cc }, null, 2)} as const

export default renderTreeTable
`
}

/** Multi-line balanced debit/credit grid editor. */
function renderSplitLineEditorModule(component: CatalogComponent, fields: ClientFieldSpec[]): string {
  const cc = component.cssClasses ?? {}
  const cls = (key: string, fallback: string): string => cc[key] ?? fallback
  const defaultSubmitLabel = component.parameters?.submitLabel?.en ?? 'Post'
  const names = {
    form: cls('form', 'sure-form'),
    table: cls('table', 'sure-table'),
    header: cls('header', 'sure-table__header'),
    cell: cls('cell', 'sure-table__cell'),
    row: cls('row', 'sure-table__row'),
    total: cls('total', 'sure-table--total'),
    num: cls('num', 'sure-num'),
    actions: cls('actions', 'sure-row-actions'),
    submit: cls('submit', 'btn-primary'),
    cancel: cls('cancel', 'btn-secondary'),
    error: cls('error', 'sure-table__error'),
  }
  return `// SPDX-License-Identifier: MIT
// Generated by sure-factor from catalog/${component.name}.yaml.
// Component: ${component.name} — balanced journal line editor, no framework.
//
// Each line has an account, memo, debit and credit. Amounts are parsed as exact
// decimal strings into BigInt minor units (no floating point); submit stays
// disabled while debits and credits differ, any amount is malformed, or an
// amount has more precision than the selected currency allows.
//
// Exact rational fractions ("1/3") are rejected by default. Pass
// allowRationals: true to splitTotals or renderSplitLineEditor to sum them as
// reduced BigInt rationals and round only the displayed totals.

export interface SplitLine {
  id?: string
  accountCode: string
  memo?: string
  debit: string | number | bigint
  credit: string | number | bigint
}

export interface SplitTotals {
  /** Exact total debit in minor units. */
  debitMinor: bigint
  /** Exact total credit in minor units. */
  creditMinor: bigint
  /** Exact difference (debit - credit) in minor units. */
  differenceMinor: bigint
  /** Decimal places used for parsing and formatting. */
  decimals: number
  /** Exact major-unit decimal strings rendered from the minor totals. */
  debit: string
  credit: string
  difference: string
  balanced: boolean
  /** False when any line amount is malformed or over-precision. */
  valid: boolean
  /** Deterministic validation messages, one per bad amount. */
  errors: string[]
}

export interface SplitLineEditorOptions {
  lines?: SplitLine[]
  currency?: string
  /** Decimal places; overrides the ISO 4217 currency minor-unit table. */
  decimals?: number
  /** GnuCash commodity SCU factor (for example 100 for two decimals). */
  scu?: number | bigint | string
  /**
   * Opt in to exact rational fractions ("1/3") in debit/credit amounts. When
   * false (the default), "/" is rejected as an invalid character.
   */
  allowRationals?: boolean
  readOnly?: boolean
  addLabel?: string
  removeLabel?: string
  /** Submit button label; defaults to the catalog component's submitLabel.en. */
  submitLabel?: string
  onChange?: (lines: SplitLine[]) => void
  onSubmit?: (lines: SplitLine[]) => void
  onCancel?: () => void
}

export type SplitDecimalOptions = Pick<SplitLineEditorOptions, 'currency' | 'decimals' | 'scu' | 'allowRationals'>
export type SplitParseResult = { ok: true; minor: bigint } | { ok: false; error: string }

const FORM_CLASS = ${JSON.stringify(names.form)}
const TABLE_CLASS = ${JSON.stringify(names.table)}
const HEADER_CLASS = ${JSON.stringify(names.header)}
const CELL_CLASS = ${JSON.stringify(names.cell)}
const ROW_CLASS = ${JSON.stringify(names.row)}
const TOTAL_CLASS = ${JSON.stringify(names.total)}
const NUM_CLASS = ${JSON.stringify(names.num)}
const ACTIONS_CLASS = ${JSON.stringify(names.actions)}
const SUBMIT_CLASS = ${JSON.stringify(names.submit)}
const CANCEL_CLASS = ${JSON.stringify(names.cancel)}
const ERROR_CLASS = ${JSON.stringify(names.error)}

const MAX_DECIMALS = 18
const DEFAULT_DECIMALS = 2
/** ISO 4217 currencies whose minor unit is not the usual two decimals. */
const CURRENCY_DECIMALS: Record<string, number> = {
  BIF: 0, CLP: 0, DJF: 0, GNF: 0, ISK: 0, JPY: 0, KMF: 0, KRW: 0,
  PYG: 0, RWF: 0, UGX: 0, UYI: 0, VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
  BHD: 3, IQD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3,
  CLF: 4, UYW: 4,
}

export function decimalsForCurrency(currency?: string | null): number {
  if (!currency) return DEFAULT_DECIMALS
  const code = String(currency).trim().toUpperCase()
  return Object.prototype.hasOwnProperty.call(CURRENCY_DECIMALS, code)
    ? CURRENCY_DECIMALS[code]!
    : DEFAULT_DECIMALS
}

function scuToDecimals(scu: number | bigint | string): number | null {
  let factor: bigint
  if (typeof scu === 'bigint') {
    factor = scu
  } else if (typeof scu === 'number') {
    if (!Number.isFinite(scu) || !Number.isInteger(scu)) return null
    factor = BigInt(scu)
  } else {
    const text = String(scu).trim()
    if (!/^\\d+$/.test(text)) return null
    factor = BigInt(text)
  }
  if (factor < 1n) return null
  let decimals = 0
  let value = factor
  while (value > 1n) {
    if (value % 10n !== 0n) return null
    value /= 10n
    decimals += 1
    if (decimals > MAX_DECIMALS) return null
  }
  return decimals
}

export function resolveDecimals(
  options: SplitDecimalOptions = {},
): { ok: true; decimals: number } | { ok: false; error: string } {
  if (options.decimals !== undefined) {
    const value = options.decimals
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_DECIMALS) {
      return { ok: false, error: 'invalid decimal places: ' + String(value) }
    }
    return { ok: true, decimals: value }
  }
  if (options.scu !== undefined) {
    const decimals = scuToDecimals(options.scu)
    if (decimals === null) {
      return { ok: false, error: 'invalid SCU factor: ' + String(options.scu) }
    }
    return { ok: true, decimals }
  }
  return { ok: true, decimals: decimalsForCurrency(options.currency) }
}

/**
 * Parse a decimal amount into exact BigInt minor units.
 *
 * Whitespace is trimmed; an empty amount is zero. Leading/trailing decimals
 * (".5", "5."), a single leading sign, and strictly grouped thousands commas
 * are accepted. Scientific notation, letters, malformed grouping, non-finite
 * numbers and non-zero digits beyond the currency's decimal places are
 * rejected — never rounded. Trailing zeroes beyond the scale are exact and
 * allowed.
 */
export function parseDecimalToMinor(
  value: string | number | bigint | null | undefined,
  decimals: number,
): SplitParseResult {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) {
    return { ok: false, error: 'invalid decimal places: ' + String(decimals) }
  }
  if (value === null || value === undefined) return { ok: true, minor: 0n }
  let text: string
  if (typeof value === 'bigint') {
    text = value.toString()
  } else if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { ok: false, error: 'amount must be finite' }
    text = Object.is(value, -0) ? '0' : String(value)
  } else if (typeof value === 'string') {
    text = value
  } else {
    return { ok: false, error: 'amount must be a decimal string' }
  }

  text = text.trim()
  if (text === '') return { ok: true, minor: 0n }
  let negative = false
  const first = text.charAt(0)
  if (first === '+' || first === '-') {
    negative = first === '-'
    text = text.slice(1)
  }
  if (text === '') return { ok: false, error: 'missing digits' }
  if (/[eE]/.test(text)) return { ok: false, error: 'scientific notation is not allowed' }
  const dot = text.indexOf('.')
  if (dot !== -1 && dot !== text.lastIndexOf('.')) {
    return { ok: false, error: 'multiple decimal points' }
  }
  let whole = dot === -1 ? text : text.slice(0, dot)
  let frac = dot === -1 ? '' : text.slice(dot + 1)
  if (whole === '' && frac === '') return { ok: false, error: 'missing digits' }
  if (whole.indexOf(',') !== -1) {
    if (!/^\\d{1,3}(?:,\\d{3})+$/.test(whole)) {
      return { ok: false, error: 'invalid thousands grouping' }
    }
    whole = whole.replace(/,/g, '')
  }
  if (!/^\\d*$/.test(whole) || !/^\\d*$/.test(frac)) {
    return { ok: false, error: 'invalid characters' }
  }
  if (whole.length + frac.length > 128) {
    return { ok: false, error: 'amount has too many digits' }
  }
  if (frac.length > decimals) {
    const extra = frac.slice(decimals)
    if (/[^0]/.test(extra)) {
      return { ok: false, error: 'more than ' + String(decimals) + ' decimal places' }
    }
    frac = frac.slice(0, decimals)
  }
  frac = frac.padEnd(decimals, '0')
  const digits = (whole === '' ? '0' : whole) + frac
  const minor = BigInt(digits)
  return { ok: true, minor: negative ? -minor : minor }
}

/** Render exact BigInt minor units as a fixed-scale major-unit decimal string. */
export function formatMinor(minor: bigint, decimals: number): string {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) {
    throw new Error('invalid decimal places: ' + String(decimals))
  }
  const negative = minor < 0n
  const abs = negative ? -minor : minor
  const factor = 10n ** BigInt(decimals)
  const whole = abs / factor
  const frac = abs % factor
  const fracText = decimals > 0 ? '.' + frac.toString().padStart(decimals, '0') : ''
  return (negative ? '-' : '') + whole.toString() + fracText
}

type SplitRational = { num: bigint; den: bigint }
type SplitRationalParseResult = { ok: true; value: SplitRational } | { ok: false; error: string }

function greatestCommonDivisor(left: bigint, right: bigint): bigint {
  let a = left < 0n ? -left : left
  let b = right < 0n ? -right : right
  while (b !== 0n) {
    const next = a % b
    a = b
    b = next
  }
  return a === 0n ? 1n : a
}

function reduceRational(num: bigint, den: bigint): SplitRational {
  if (den === 0n) throw new Error('rational denominator must not be zero')
  if (den < 0n) {
    num = -num
    den = -den
  }
  if (num === 0n) return { num: 0n, den: 1n }
  const divisor = greatestCommonDivisor(num, den)
  return { num: num / divisor, den: den / divisor }
}

function parseRationalValue(
  value: string | number | bigint | null | undefined,
  decimals: number,
): SplitRationalParseResult {
  if (value === null || value === undefined) return { ok: true, value: { num: 0n, den: 1n } }
  if (typeof value === 'string' && value.indexOf('/') !== -1) {
    const text = value.trim()
    if (text === '') return { ok: false, error: 'invalid fraction' }
    const slash = text.indexOf('/')
    if (slash !== text.lastIndexOf('/')) return { ok: false, error: 'invalid fraction' }
    let numText = text.slice(0, slash)
    const denText = text.slice(slash + 1)
    if (numText === '' || denText === '') return { ok: false, error: 'invalid fraction' }
    if (numText.startsWith('-') || denText.startsWith('-')) {
      return { ok: false, error: 'negative fractions are not allowed' }
    }
    if (numText.startsWith('+')) numText = numText.slice(1)
    if (denText.startsWith('+')) return { ok: false, error: 'invalid fraction' }
    if (!/^\\d+$/.test(numText) || !/^\\d+$/.test(denText)) {
      return { ok: false, error: 'invalid fraction' }
    }
    if (numText.length > 128 || denText.length > 128) {
      return { ok: false, error: 'fraction has too many digits' }
    }
    const den = BigInt(denText)
    if (den === 0n) return { ok: false, error: 'denominator must not be zero' }
    return { ok: true, value: reduceRational(BigInt(numText), den) }
  }
  const parsed = parseDecimalToMinor(value, decimals)
  if (!parsed.ok) return { ok: false, error: parsed.error }
  return { ok: true, value: reduceRational(parsed.minor, 10n ** BigInt(decimals)) }
}

function addRational(left: SplitRational, right: SplitRational): SplitRational {
  return reduceRational(left.num * right.den + right.num * left.den, left.den * right.den)
}

function subtractRational(left: SplitRational, right: SplitRational): SplitRational {
  return reduceRational(left.num * right.den - right.num * left.den, left.den * right.den)
}

/** Round a rational major-unit value to minor units, half away from zero. */
function roundRationalToMinor(value: SplitRational, decimals: number): bigint {
  const negative = value.num < 0n
  const abs = negative ? -value.num : value.num
  const scaled = abs * (10n ** BigInt(decimals))
  let quotient = scaled / value.den
  const remainder = scaled % value.den
  if (remainder * 2n >= value.den) quotient += 1n
  if (quotient === 0n) return 0n
  return negative ? -quotient : quotient
}

${GENERATED_H_SOURCE}

function splitRationalTotals(lines: SplitLine[], decimals: number): SplitTotals {
  let debit: SplitRational = { num: 0n, den: 1n }
  let credit: SplitRational = { num: 0n, den: 1n }
  const errors: string[] = []
  lines.forEach((line, index) => {
    const debitParsed = parseRationalValue(line.debit, decimals)
    if (debitParsed.ok) debit = addRational(debit, debitParsed.value)
    else errors.push('Line ' + String(index + 1) + ' debit: ' + debitParsed.error)
    const creditParsed = parseRationalValue(line.credit, decimals)
    if (creditParsed.ok) credit = addRational(credit, creditParsed.value)
    else errors.push('Line ' + String(index + 1) + ' credit: ' + creditParsed.error)
  })
  const difference = subtractRational(debit, credit)
  const valid = errors.length === 0
  const debitMinor = roundRationalToMinor(debit, decimals)
  const creditMinor = roundRationalToMinor(credit, decimals)
  const differenceMinor = roundRationalToMinor(difference, decimals)
  return {
    debitMinor,
    creditMinor,
    differenceMinor,
    decimals,
    debit: formatMinor(debitMinor, decimals),
    credit: formatMinor(creditMinor, decimals),
    difference: formatMinor(differenceMinor, decimals),
    balanced: valid && difference.num === 0n,
    valid,
    errors,
  }
}

export function splitTotals(lines: SplitLine[], options: SplitDecimalOptions = {}): SplitTotals {
  const resolved = resolveDecimals(options)
  if (!resolved.ok) {
    return {
      debitMinor: 0n,
      creditMinor: 0n,
      differenceMinor: 0n,
      decimals: 0,
      debit: '0',
      credit: '0',
      difference: '0',
      balanced: false,
      valid: false,
      errors: [resolved.error],
    }
  }
  const decimals = resolved.decimals
  const hasRational = lines.some((line) =>
    (typeof line.debit === 'string' && line.debit.indexOf('/') !== -1) ||
    (typeof line.credit === 'string' && line.credit.indexOf('/') !== -1),
  )
  if (options.allowRationals === true && hasRational) {
    return splitRationalTotals(lines, decimals)
  }
  let debit = 0n
  let credit = 0n
  const errors: string[] = []
  lines.forEach((line, index) => {
    const debitParsed = parseDecimalToMinor(line.debit, decimals)
    if (debitParsed.ok) debit += debitParsed.minor
    else errors.push('Line ' + String(index + 1) + ' debit: ' + debitParsed.error)
    const creditParsed = parseDecimalToMinor(line.credit, decimals)
    if (creditParsed.ok) credit += creditParsed.minor
    else errors.push('Line ' + String(index + 1) + ' credit: ' + creditParsed.error)
  })
  const difference = debit - credit
  const valid = errors.length === 0
  return {
    debitMinor: debit,
    creditMinor: credit,
    differenceMinor: difference,
    decimals,
    debit: formatMinor(debit, decimals),
    credit: formatMinor(credit, decimals),
    difference: formatMinor(difference, decimals),
    balanced: valid && debit === credit,
    valid,
    errors,
  }
}

export function isBalanced(lines: SplitLine[], options: SplitDecimalOptions = {}): boolean {
  return splitTotals(lines, options).balanced
}

export function renderSplitLineEditor(options: SplitLineEditorOptions = {}): HTMLElement {
  const decimalConfig: SplitDecimalOptions = {
    currency: options.currency,
    decimals: options.decimals,
    scu: options.scu,
    allowRationals: options.allowRationals,
  }
  const resolved = resolveDecimals(decimalConfig)
  if (!resolved.ok) throw new Error(resolved.error)
  const decimals = resolved.decimals
  const parseOptions: SplitDecimalOptions = { decimals, allowRationals: options.allowRationals }
  const lines: SplitLine[] = (options.lines ?? [{ accountCode: '', memo: '', debit: 0, credit: 0 }]).map((line) => ({ ...line }))
  const readOnly = options.readOnly === true
  const form = h('form', { class: FORM_CLASS, 'aria-label': 'Journal lines', novalidate: true })
  const table = h('table', { class: TABLE_CLASS })
  const thead = h('thead', null, h('tr', null,
    h('th', { class: HEADER_CLASS, scope: 'col' }, 'Account'),
    h('th', { class: HEADER_CLASS, scope: 'col' }, 'Memo'),
    h('th', { class: HEADER_CLASS + ' ' + NUM_CLASS, scope: 'col' }, 'Debit'),
    h('th', { class: HEADER_CLASS + ' ' + NUM_CLASS, scope: 'col' }, 'Credit'),
    h('th', { class: HEADER_CLASS, scope: 'col' }, ''),
  ))
  const tbody = h('tbody')
  const totals = splitTotals(lines, parseOptions)
  const footer = h('tfoot')
  const totalRow = h('tr', { class: ROW_CLASS })
  totalRow.appendChild(h('td', { class: CELL_CLASS + ' ' + TOTAL_CLASS, colspan: 2 }, 'Total'))
  const debitTotal = h('td', { class: CELL_CLASS + ' ' + TOTAL_CLASS + ' ' + NUM_CLASS }, totals.valid ? totals.debit : '\\u2014')
  const creditTotal = h('td', { class: CELL_CLASS + ' ' + TOTAL_CLASS + ' ' + NUM_CLASS }, totals.valid ? totals.credit : '\\u2014')
  const statusText = (next: SplitTotals): string => next.valid
    ? (next.balanced ? 'Balanced' : next.difference)
    : 'Invalid amount'
  const diffCell = h('td', { class: CELL_CLASS + ' ' + TOTAL_CLASS + (totals.balanced ? ' ' + NUM_CLASS : ' ' + ERROR_CLASS) }, statusText(totals))
  diffCell.title = totals.errors.join('; ')
  totalRow.appendChild(debitTotal)
  totalRow.appendChild(creditTotal)
  totalRow.appendChild(diffCell)
  footer.appendChild(totalRow)
  const submit = h('button', { type: 'submit', class: SUBMIT_CLASS, disabled: !totals.balanced || readOnly }, options.submitLabel ?? ${JSON.stringify(defaultSubmitLabel)})
  const actions = h('div', { class: ACTIONS_CLASS })
  const refresh = (): void => {
    const next = splitTotals(lines, parseOptions)
    debitTotal.textContent = next.valid ? next.debit : '\\u2014'
    creditTotal.textContent = next.valid ? next.credit : '\\u2014'
    diffCell.textContent = statusText(next)
    diffCell.title = next.errors.join('; ')
    diffCell.className = CELL_CLASS + ' ' + TOTAL_CLASS + (next.balanced ? ' ' + NUM_CLASS : ' ' + ERROR_CLASS)
    submit.disabled = !next.balanced || readOnly
    options.onChange?.(lines.map((line) => ({ ...line })))
  }
  const addButton = h('button', { type: 'button', class: CANCEL_CLASS, disabled: readOnly, onclick: () => {
    lines.push({ accountCode: '', memo: '', debit: 0, credit: 0 })
    renderRows()
    refresh()
  } }, options.addLabel ?? 'Add line')
  const renderRows = (): void => {
    tbody.replaceChildren()
    lines.forEach((line, index) => {
      const row = h('tr', { class: ROW_CLASS })
      const input = (value: string, onInput: (next: string) => void, type = 'text'): HTMLInputElement =>
        h('input', { type, value, disabled: readOnly, oninput: (event: Event) => {
          onInput((event.target as HTMLInputElement).value)
          refresh()
        } })
      const accountCell = h('td', { class: CELL_CLASS }, input(line.accountCode, (v) => { line.accountCode = v }))
      const memoCell = h('td', { class: CELL_CLASS }, input(line.memo ?? '', (v) => { line.memo = v }))
      const debitCell = h('td', { class: CELL_CLASS + ' ' + NUM_CLASS }, input(String(line.debit ?? ''), (v) => { line.debit = v }, 'text'))
      const creditCell = h('td', { class: CELL_CLASS + ' ' + NUM_CLASS }, input(String(line.credit ?? ''), (v) => { line.credit = v }, 'text'))
      const remove = h('button', { type: 'button', class: CANCEL_CLASS, disabled: readOnly || lines.length <= 1, onclick: () => {
        lines.splice(index, 1)
        renderRows()
        refresh()
      } }, options.removeLabel ?? 'Remove')
      row.appendChild(accountCell)
      row.appendChild(memoCell)
      row.appendChild(debitCell)
      row.appendChild(creditCell)
      row.appendChild(h('td', { class: CELL_CLASS }, remove))
      tbody.appendChild(row)
    })
  }
  renderRows()
  table.appendChild(thead)
  table.appendChild(tbody)
  table.appendChild(footer)
  form.appendChild(table)
  actions.appendChild(addButton)
  actions.appendChild(submit)
  if (options.onCancel) {
    actions.appendChild(h('button', { type: 'button', class: CANCEL_CLASS, disabled: readOnly, onclick: () => options.onCancel?.() }, 'Cancel'))
  }
  form.appendChild(actions)
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const next = splitTotals(lines, parseOptions)
    if (!next.valid || !next.balanced || readOnly) return
    options.onSubmit?.(lines.map((line) => ({ ...line })))
  })
  return form
}

export const GENERATED_FIELDS = ${JSON.stringify(fields, null, 2)}

export const CSS_CLASSES = ${JSON.stringify({ ...cc }, null, 2)} as const

export default renderSplitLineEditor
`
}

/** Approval decision banner with title, explanation and actions. */
function renderApprovalBannerModule(component: CatalogComponent): string {
  const cc = component.cssClasses ?? {}
  const cls = (key: string, fallback: string): string => cc[key] ?? fallback
  const names = {
    root: cls('root', 'sure-panel'),
    title: cls('title', 'sure-form__title'),
    message: cls('message', 'sure-note'),
    actions: cls('actions', 'sure-row-actions'),
    approve: cls('approve', 'btn-primary'),
    reject: cls('reject', 'btn-secondary'),
    action: cls('action', cls('reject', 'btn-secondary')),
  }
  return `// SPDX-License-Identifier: MIT
// Generated by sure-factor from catalog/${component.name}.yaml.
// Component: ${component.name} — approval banner, no framework, no dependencies.

export interface ApprovalAction {
  id: string
  label: string
  kind?: 'approve' | 'reject' | 'neutral'
  disabled?: boolean
  onClick?: () => void
}

export interface ApprovalBannerOptions {
  title: string
  message?: string
  status?: 'pending' | 'approved' | 'rejected' | string
  requester?: string
  actions?: ApprovalAction[]
  onAction?: (id: string) => void
}

const ROOT_CLASS = ${JSON.stringify(names.root)}
const TITLE_CLASS = ${JSON.stringify(names.title)}
const MESSAGE_CLASS = ${JSON.stringify(names.message)}
const ACTIONS_CLASS = ${JSON.stringify(names.actions)}
const APPROVE_CLASS = ${JSON.stringify(names.approve)}
const REJECT_CLASS = ${JSON.stringify(names.reject)}
const ACTION_CLASS = ${JSON.stringify(names.action)}

${GENERATED_H_SOURCE}

export function renderApprovalBanner(options: ApprovalBannerOptions): HTMLElement {
  const root = h('section', {
    class: ROOT_CLASS,
    role: 'region',
    'aria-label': options.title,
    'data-status': options.status ?? 'pending',
  })
  root.appendChild(h('h2', { class: TITLE_CLASS }, options.title))
  if (options.message) root.appendChild(h('p', { class: MESSAGE_CLASS }, options.message))
  if (options.requester) root.appendChild(h('p', { class: MESSAGE_CLASS, 'data-role': 'requester' }, options.requester))
  const actions: ApprovalAction[] = options.actions ?? [
    { id: 'approve', label: 'Approve', kind: 'approve' },
    { id: 'reject', label: 'Reject', kind: 'reject' },
  ]
  const bar = h('div', { class: ACTIONS_CLASS })
  for (const action of actions) {
    const kind = action.kind ?? (action.id === 'reject' ? 'reject' : 'approve')
    const buttonClass = kind === 'approve' ? APPROVE_CLASS : kind === 'reject' ? REJECT_CLASS : ACTION_CLASS
    bar.appendChild(h('button', {
      type: 'button',
      class: buttonClass,
      disabled: action.disabled === true,
      onclick: () => {
        action.onClick?.()
        options.onAction?.(action.id)
      },
    }, action.label))
  }
  root.appendChild(bar)
  return root
}

export const CSS_CLASSES = ${JSON.stringify({ ...cc }, null, 2)} as const

export default renderApprovalBanner
`
}

function renderModule(
  component: CatalogComponent,
  fields: ClientFieldSpec[],
  options: ClientGenerateOptions,
): string {
  const cc = component.cssClasses ?? {}
  const cls = (key: string, fallback: string): string => cc[key] ?? fallback
  const formClass = cls('form', 'sure-form')
  const fieldClass = cls('field', 'sure-form__field')
  const labelClass = cls('label', 'sure-form__label')
  const inputClass = cls('input', 'sure-form__input')
  const errorClass = cls('error', 'sure-form__error')
  const helpClass = cls('help', 'sure-form__help')
  const messageClass = cls('message', 'sure-form__message')
  const titleClass = cls('title', 'sure-form__title')
  const groupClass = cls('group', 'sure-form__group')
  const actionsClass = cls('actions', 'sure-form__actions')
  const submitClass = cls('submit', 'btn-primary')
  const cancelClass = cls('cancel', 'btn-secondary')

  return `// SPDX-License-Identifier: MIT
// Generated by sure-factor from catalog/${component.name}.yaml.
// Component: ${component.name} — DOM renderer, no framework, no dependencies.
//
// The form is driven by a FormSpec supplied by the server, so one module
// renders every entity. Field names come from the catalog-matched columns of
// the schema this was generated against.

${HOST_ADDRESS_RUNTIME_SOURCE}

export interface FieldHints {
  placeholder?: string
  help?: string
  error?: {
    required?: string
    format?: string
    tooShort?: string
    tooLong?: string
    codes?: Partial<Record<HostAddressErrorCode, string>>
  }
}

export interface FieldSpec {
  name: string
  label: string
  /** Present value (including "") wins over hints.help; undefined falls back. */
  help?: string
  /** Section heading this field belongs to, when the schema declares one. */
  group?: string | null
  required: boolean
  control: 'text' | 'password' | 'select' | 'textarea' | 'hidden'
  /** HTML input type when the control is a text or password input. */
  inputType?: 'text' | 'email' | 'number' | 'date' | 'password' | 'tel'
  type: string
  options?: string[]
  readOnly?: boolean
  secret?: boolean
  json?: boolean
  validation?: { regex?: string | null; minLength?: number | null; maxLength?: number | null }
  hints?: FieldHints
  sanitize: string[]
  source: { table: string; column: string } | null
  /** Optional grid span in 'grid' layout; 'full' spans all columns. */
  span?: 1 | 2 | 'full'
  /** Optional virtual keyboard & numeric alignment hint. */
  inputMode?: 'decimal' | 'numeric' | 'search' | 'text'
  autocapitalize?: 'none' | 'sentences' | 'words' | 'characters'
  autocomplete?: string
  spellcheck?: 'true' | 'false'
  hostAddress?: HostAddressOptions
}

export interface FormSpec {
  id: string
  title: string
  fields: FieldSpec[]
}

export interface DetailedFormError {
  code: string
  message: string
}

export interface DetailedFormResult {
  valid: boolean
  errors: Record<string, string>
  fields: Record<string, DetailedFormError>
}

const HOST_ADDRESS_DEFAULT_MESSAGES: Record<HostAddressErrorCode, string> = ${JSON.stringify(HOST_ADDRESS_ERROR_DEFAULTS, null, 2)}

function hostAddressOptions(field: FieldSpec): HostAddressOptions | undefined {
  if (field.type !== 'host-address' && field.hostAddress === undefined) return undefined
  const opts: HostAddressOptions = { ...(field.hostAddress ?? {}) }
  if (opts.maxLength === undefined) {
    const fallback = field.validation?.maxLength
    if (typeof fallback === 'number' && Number.isFinite(fallback) && Number.isInteger(fallback) && fallback > 0) {
      opts.maxLength = fallback
    }
  }
  return opts
}

/** Minimal element factory. Children may be nodes, strings, or nested arrays. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Record<string, unknown> | null,
  ...children: Array<Node | string | null | undefined | Array<Node | string | null | undefined>>
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue
      if (key === 'class') el.className = String(value)
      else if (key.startsWith('on') && typeof value === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), value as EventListener)
      } else if (key === 'style' && typeof value === 'object' && value !== null) Object.assign(el.style, value)
      else if (value === true) el.setAttribute(key, '')
      else el.setAttribute(key, String(value))
    }
  }
  const add = (child: Node | string | null | undefined | Array<Node | string | null | undefined>): void => {
    if (child === null || child === undefined) return
    if (Array.isArray(child)) {
      for (const c of child) add(c)
      return
    }
    el.appendChild(typeof child === 'string' ? document.createTextNode(child) : child)
  }
  for (const child of children) add(child)
  return el
}

function fieldId(name: string): string {
  return \`field-\${name}\`
}

/** One labelled control plus its help and error text. */
export function renderField(
  field: FieldSpec,
  value: string,
  error: string | undefined,
  busy: boolean,
  onChange: (name: string, value: string) => void,
): HTMLElement {
  const id = fieldId(field.name)
  const effectiveHelp = field.help !== undefined ? field.help : (field.hints?.help ?? '')
  const describedBy = error ? \`\${id}-error\` : effectiveHelp ? \`\${id}-help\` : undefined
  const rawHostOptions = field.hostAddress
  const omitMaxlength = field.control === 'textarea'
    || ((field.type === 'host-address' || rawHostOptions !== undefined) && (
      rawHostOptions?.allowPort === true
      || rawHostOptions?.allowBrackets === true
      || rawHostOptions?.maxLength !== undefined
    ))
  const maxLength = omitMaxlength ? undefined : (field.validation?.maxLength ?? undefined)

  const common: Record<string, unknown> = {
    id,
    class: ${JSON.stringify(inputClass)},
    name: field.name,
    required: field.required,
    disabled: field.readOnly === true || busy,
    readOnly: field.readOnly === true,
    autocomplete: field.autocomplete !== undefined
      ? field.autocomplete
      : (field.control === 'password' ? 'new-password' : 'off'),
    autocapitalize: field.autocapitalize,
    spellcheck: field.control === 'textarea' ? (field.spellcheck ?? 'false') : field.spellcheck,
    'aria-invalid': error ? 'true' : 'false',
    'aria-describedby': describedBy,
    placeholder: field.hints?.placeholder ?? '',
    minlength: field.validation?.minLength ?? undefined,
    maxlength: maxLength,
    oninput: (e: Event) => onChange(field.name, (e.target as HTMLInputElement).value),
  }

  let control: HTMLElement
  if (field.control === 'select') {
    const select = h('select', common)
    if (!field.required) {
      const blank = h('option', { value: '' }, '\\u2014')
      select.appendChild(blank)
    }
    for (const opt of field.options ?? []) {
      select.appendChild(h('option', { value: opt }, opt))
    }
    select.value = value || (field.options?.[0] ?? '')
    control = select
  } else if (field.control === 'textarea') {
    const textarea = h('textarea', { ...common, rows: 5, spellcheck: field.spellcheck ?? 'false' })
    textarea.value = value
    control = textarea
  } else {
    // The HTML input type comes from the column's SQL type and catalog type,
    // so a money column is a number input and a date is a date picker rather
    // than a text box the browser cannot help with.
    const type = field.control === 'password' ? 'password' : (field.inputType ?? 'text')
    const inputProps: Record<string, unknown> = { ...common, type }
    if (field.inputMode) {
      inputProps.inputmode = field.inputMode
      if (field.inputMode === 'decimal') inputProps.class = ${JSON.stringify(inputClass)} + ' sure-num'
    }
    const input = h('input', inputProps)
    input.value = value
    control = input
  }

  const label = h('label', { class: ${JSON.stringify(labelClass)}, for: id }, field.label)
  if (field.required) label.appendChild(h('span', { 'aria-hidden': 'true' }, ' *'))

  const parts: HTMLElement[] = [label, control]
  // The message container is always rendered, even when empty: it is the third
  // row of the field, and a grouped form reserves that row so an error cannot
  // reflow the rows below it.
  {
    // Help and error share ONE message row, so a field is always three rows
    // tall (label / control / message) whether or not it has anything to say.
    // That is what lets a grouped form align rows across columns.
    const message = h('div', { class: ${JSON.stringify(messageClass)} })
    // An error replaces the help text rather than stacking with it: one reason
    // per row keeps the reserved line one line tall, so nothing below moves.
    if (!error && effectiveHelp !== '') {
      message.appendChild(h('div', { class: ${JSON.stringify(helpClass)}, id: \`\${id}-help\` }, effectiveHelp))
    }
    if (error) {
      message.appendChild(h('div', { class: ${JSON.stringify(errorClass)}, id: \`\${id}-error\`, role: 'alert' }, error))
    }
    parts.push(message)
  }
  // data-field is the stable hook a product uses to widen one control or point
  // layout CSS at it, without restyling the catalog classes.
  const wrapperClass = field.span === 'full' || field.control === 'textarea'
    ? ${JSON.stringify(fieldClass)} + ' sure-form__field--wide'
    : ${JSON.stringify(fieldClass)}
  return h('div', { class: wrapperClass, 'data-field': field.name }, ...parts)
}

export interface FormOptions {
  values?: Record<string, string>
  errors?: Record<string, string>
  busy?: boolean
  submitLabel?: string
  onChange: (name: string, value: string) => void
  onSubmit: (values: Record<string, string>) => void
  onCancel?: () => void
  /** Called instead of onSubmit when the values fail validation. */
  onInvalid?: (errors: Record<string, string>) => void
  /** Set false to submit without validating — e.g. for a draft save. */
  validate?: boolean
  /** Form layout mode. Defaults to 'stack' (unchanged). */
  layout?: 'stack' | 'grid' | 'inline'
  /** Suppress the visible <h2> title while keeping aria-label on <form>. Defaults true when layout === 'inline'. */
  hideTitle?: boolean
}

/**
 * Validate a form's values against its spec.
 *
 * The catalog carries the rules (required, regex, min/max length, JSON), and
 * every consumer had been re-implementing this — the management console kept
 * its own copy in formspec.ts. Rules live in the generated module so they
 * cannot drift from the fields they describe.
 *
 * Returns field name → message; an empty object means valid. Never throws: a
 * malformed regex in the catalog is treated as "no constraint" rather than
 * failing the form.
 */
export function validateFormDetailed(
  spec: FormSpec,
  values: Record<string, string>,
): DetailedFormResult {
  const errors: Record<string, string> = {}
  const fields: Record<string, DetailedFormError> = {}
  const record = (field: FieldSpec, code: string, message: string): void => {
    errors[field.name] = message
    fields[field.name] = { code, message }
  }

  for (const field of spec.fields) {
    if (field.control === 'hidden') continue
    const value = values[field.name] ?? ''
    const v = field.validation ?? {}

    if (field.required && value.trim() === '') {
      record(field, 'EMPTY', field.hints?.error?.required ?? \`\${field.label} is required\`)
      continue
    }

    const isHostAddress = field.type === 'host-address' || field.hostAddress !== undefined
    if (isHostAddress) {
      // Optional whitespace-only values are treated like optional empty ones.
      if (value.trim() === '') continue
      const result = validateHostAddress(value, hostAddressOptions(field))
      if (!result.ok) {
        const message = field.hints?.error?.codes?.[result.code]
          ?? HOST_ADDRESS_DEFAULT_MESSAGES[result.code]
          ?? 'Invalid host or IP address'
        record(field, result.code, message)
      }
      continue
    }

    if (value === '') continue

    if (field.json) {
      try {
        JSON.parse(value)
      } catch {
        record(field, 'INVALID_JSON', 'must be valid JSON')
        continue
      }
    }

    if (v.regex) {
      let ok = true
      try {
        ok = new RegExp(v.regex, 'u').test(value)
      } catch {
        ok = true
      }
      if (!ok) {
        record(field, 'INVALID_FORMAT', field.hints?.error?.format ?? \`\${field.label} has an invalid format\`)
        continue
      }
    }

    if (v.minLength != null && value.length < v.minLength) {
      record(
        field,
        'TOO_SHORT',
        field.hints?.error?.tooShort ?? \`\${field.label} must be at least \${v.minLength} characters\`,
      )
      continue
    }
    if (v.maxLength != null && field.control !== 'textarea' && value.length > v.maxLength) {
      record(
        field,
        'TOO_LONG',
        field.hints?.error?.tooLong ?? \`\${field.label} must be at most \${v.maxLength} characters\`,
      )
    }
  }
  return { valid: Object.keys(fields).length === 0, errors, fields }
}

export function validateForm(
  spec: FormSpec,
  values: Record<string, string>,
): Record<string, string> {
  return validateFormDetailed(spec, values).errors
}

/**
 * Sanitise values using each field's catalog sanitisation steps.
 *
 * The steps come from the FormSpec, so they are the same ones the server
 * applies. An unknown step is skipped rather than throwing, and a field with
 * none declared still gets trimmed.
 */
export function sanitizeForm(
  spec: FormSpec,
  values: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const field of spec.fields) {
    if (field.control === 'hidden') {
      out[field.name] = values[field.name] ?? ''
      continue
    }
    let value = values[field.name] ?? ''
    const isHostAddress = field.type === 'host-address' || field.hostAddress !== undefined
    // maxLength bounds the stored value; \`slice\` in the catalog's own recipe
    // does too, but only where the recipe asks for it. A textarea and
    // host-address fields are exempt so ports/brackets are not truncated and
    // validation owns TOO_LONG.
    const max = isHostAddress ? null : v_max(field)
    for (const step of field.sanitize?.length ? field.sanitize : ['trim']) {
      // The recipe names the length as a token, slice(0, maxLength); it is
      // resolved here, not inside the step, so a null bound means no bound.
      value = applyStep(value, step, max)
    }
    if (max && field.control !== 'textarea') {
      value = value.slice(0, max)
    }
    if (isHostAddress) {
      const opts = hostAddressOptions(field)
      if (opts?.normalizeOutput === 'canonical') {
        const result = validateHostAddress(value, opts)
        if (result.ok) value = result.value
      }
    }
    out[field.name] = value
  }
  return out
}

/**
 * One sanitisation step, duplicated here rather than imported so the generated
 * module stays dependency-free. A step it does not know is a no-op: the
 * catalog may name one a future version adds, and that should not blank a
 * user's input.
 */
function applyStep(value: string, step: string, maxLength: number | null): string {
  const call = step.match(/^(\\w+)\\(([^)]*)\\)$/)
  if (call) {
    const args = call[2].split(',').map((a) => a.trim()).filter(Boolean)
    switch (call[1]) {
      case 'normalize': return value.normalize(args[0] ?? 'NFKC')
      case 'slice': {
        const start = Number(args[0] ?? 0)
        const rawEnd = args[1]
        const end = rawEnd === undefined
          ? undefined
          : rawEnd === 'maxLength'
            ? (maxLength ?? undefined)
            : Number(rawEnd)
        // An unbounded or unparseable bound must not truncate: String.slice
        // turns NaN into 0, which silently blanked every field whose catalog
        // type declares no maxLength.
        if (!Number.isFinite(start)) return value
        if (end !== undefined && !Number.isFinite(end)) return value
        return value.slice(start, end)
      }
      default: break
    }
  }
  switch (step) {
    case 'trim': return value.trim()
    case 'lowercase': return value.toLowerCase()
    case 'uppercase': return value.toUpperCase()
    case 'htmlEscape': return value
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#x2F;')
    case 'stripNonDigits': return value.replace(/\\D/g, '')
    case 'collapseWhitespace': return value.replace(/\\s+/g, ' ').trim()
    case 'stripControl': return value.replace(/[\\u0000-\\u001F\\u007F-\\u009F]/g, '')
    case 'stripDirectionOverrides': return value.replace(/[\\u202A-\\u202E\\u2066-\\u2069]/g, '')
    case 'stripZeroWidth': return value.replace(/[\\u200B-\\u200D\\uFEFF]/g, '')
    default: return value
  }
}

function v_max(field: { validation?: { maxLength?: number | null } }): number | null {
  const n = field.validation?.maxLength
  return typeof n === 'number' && n > 0 ? n : null
}

/** Render a FormSpec into a form element wired to the supplied callbacks. */
export function renderForm(spec: FormSpec, options: FormOptions): HTMLFormElement {
  const values = options.values ?? {}
  const errors = options.errors ?? {}
  const busy = options.busy ?? false
  const layout = options.layout ?? 'stack'

  const visible = spec.fields.filter((f) => f.control !== 'hidden')
  const form = h('form', {
    class: ${JSON.stringify(formClass)} + (layout === 'grid' ? ' sure-form--grid' : layout === 'inline' ? ' sure-form--inline' : ''),
    'aria-label': spec.title,
    novalidate: true,
    onsubmit: (e: Event) => {
      e.preventDefault()
      if (busy) return
      if (options.validate === false) {
        options.onSubmit(values)
        return
      }
      // Validate before handing anything over. The rules come from the catalog
      // via the spec, so a malformed value never leaves the browser.
      const found = validateForm(spec, values)
      if (Object.keys(found).length === 0) {
        options.onSubmit(sanitizeForm(spec, values))
        return
      }
      // Tell the caller what is wrong; it owns the render loop and decides how
      // to show it.
      if (options.onInvalid) options.onInvalid(found)
      else options.onSubmit(values)
    },
  })

  const hideTitle = options.hideTitle ?? (layout === 'inline')
  if (!hideTitle) {
    form.appendChild(h('h2', { class: ${JSON.stringify(titleClass)} }, spec.title))
  }

  // Fields may declare a group (a section in the source schema). With no
  // groups this stays the single-column form it always was; with groups the
  // order they first appear in is the order the sections render.
  const grouped = visible.some((field) => field.group)
  if (!grouped) {
    for (const field of visible) {
      form.appendChild(renderField(field, values[field.name] ?? '', errors[field.name], busy, options.onChange))
    }
  } else {
    const order: string[] = []
    const sections = new Map<string, FieldSpec[]>()
    for (const field of visible) {
      const name = field.group ?? ''
      if (!sections.has(name)) {
        sections.set(name, [])
        order.push(name)
      }
      sections.get(name)!.push(field)
    }
    for (const name of order) {
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
      const section = h('section', {
        class: ${JSON.stringify(groupClass)},
        ...(slug ? { 'data-group': slug } : {}),
      })
      if (name) section.appendChild(h('h3', { class: ${JSON.stringify(titleClass)} }, name))
      for (const field of sections.get(name) ?? []) {
        section.appendChild(renderField(field, values[field.name] ?? '', errors[field.name], busy, options.onChange))
      }
      form.appendChild(section)
    }
  }

  const actions = h('div', { class: ${JSON.stringify(actionsClass)} })
  actions.appendChild(h('button', { class: ${JSON.stringify(submitClass)}, type: 'submit', disabled: busy },
    options.submitLabel ?? 'Save'))
  if (options.onCancel) {
    actions.appendChild(h('button', {
      class: ${JSON.stringify(cancelClass)},
      type: 'button',
      disabled: busy,
      onclick: () => options.onCancel?.(),
    }, 'Cancel'))
  }
  form.appendChild(actions)
  return form
}

/** The fields this module was generated for, for a server to fill a spec from. */
export const GENERATED_FIELDS: FieldSpec[] = ${JSON.stringify(fields, null, 2)}

export const CSS_CLASSES = ${JSON.stringify({ ...cc }, null, 2)} as const

export default renderForm
`
}

/**
 * A component is rendered as a table when its catalog entry declares table
 * row/cell classes. Without this every component would get the same form
 * renderer — asking for `data-table` produced a form module with `sure-table`
 * class names on it. `header` alone is shared by forms (auth screens declare a
 * `sure-auth__header`), so it must not classify a component as a table.
 */
function isTableComponent(component: CatalogComponent): boolean {
  const cc = component.cssClasses ?? {}
  return typeof cc.row === 'string' || typeof cc.cell === 'string'
}

/**
 * The table renderer. Shares the element factory with the form module, but
 * emits `<table>` markup and a column renderer rather than labelled controls.
 */
function renderTableModule(component: CatalogComponent, fields: ClientFieldSpec[]): string {
  const cc = component.cssClasses ?? {}
  const cls = (key: string, fallback: string): string => cc[key] ?? fallback
  const tableClass = cls('form', 'sure-table')
  const headerClass = cls('header', cls('label', 'sure-table__header'))
  const cellClass = cls('cell', cls('field', 'sure-table__cell'))
  const rowClass = cc.row ?? ''
  const errorClass = cls('error', 'sure-table__error')

  return `// SPDX-License-Identifier: MIT
// Generated by sure-factor from catalog/${component.name}.yaml.
// Component: ${component.name} — DOM table renderer, no framework.
//
// Columns are derived from the catalog-matched columns of the schema this was
// generated against. Pass rows as plain objects keyed by field name.

export interface ColumnSpec {
  /** Field name, used to read the value off each row. */
  name: string
  label: string
  /** Right-align header and cells with tabular numerals (.sure-num). */
  numeric?: boolean
  /** Rendered instead of the raw value when the row has no such key. */
  emptyText?: string
}

export interface TableOptions {
  columns?: ColumnSpec[]
  rows: Array<Record<string, unknown>>
  emptyText?: string
  selectedId?: string | null
  onRowClick?: (row: Record<string, unknown>) => void
  /** Row identity; defaults to \`id\`. */
  idKey?: string
}

/** Minimal element factory. Children may be nodes, strings, or nested arrays. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Record<string, unknown> | null,
  ...children: Array<Node | string | null | undefined | Array<Node | string | null | undefined>>
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue
      if (key === 'class') el.className = String(value)
      else if (key.startsWith('on') && typeof value === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), value as EventListener)
      } else if (key === 'style' && typeof value === 'object' && value !== null) Object.assign(el.style, value)
      else if (value === true) el.setAttribute(key, '')
      else el.setAttribute(key, String(value))
    }
  }
  const add = (child: Node | string | null | undefined | Array<Node | string | null | undefined>): void => {
    if (child === null || child === undefined) return
    if (Array.isArray(child)) {
      for (const c of child) add(c)
      return
    }
    el.appendChild(typeof child === 'string' ? document.createTextNode(child) : child)
  }
  for (const child of children) add(child)
  return el
}

/**
 * A cell value may be a plain value (rendered as text), an array (joined), or
 * a Node (appended as-is). Accepting Nodes matters because status badges and
 * action buttons are elements, and stringifying one would put
 * "[object HTMLElement]" in the table.
 */
function appendCell(td: HTMLElement, value: unknown, emptyText: string): void {
  if (value === null || value === undefined || value === '') {
    td.appendChild(document.createTextNode(emptyText))
    return
  }
  if (Array.isArray(value)) {
    const text = value.length > 0 ? value.join(', ') : emptyText
    td.appendChild(document.createTextNode(text))
    return
  }
  if (typeof value === 'object' && 'nodeType' in (value as Node)) {
    td.appendChild(value as Node)
    return
  }
  td.appendChild(document.createTextNode(String(value)))
}

export function renderTable(options: TableOptions): HTMLElement {
  const columns: ColumnSpec[] = options.columns ?? GENERATED_COLUMNS
  const idKey = options.idKey ?? 'id'

  if (options.rows.length === 0) {
    return h('p', { class: ${JSON.stringify(errorClass)}, role: 'status' },
      options.emptyText ?? 'Nothing here yet.')
  }

  const head = h('tr', null,
    ...columns.map((c) => h('th', {
      class: ${JSON.stringify(headerClass)} + (c.numeric ? ' sure-num' : ''),
      scope: 'col',
    }, c.label)),
  )

  const body = h('tbody', null,
    ...options.rows.map((row) => {
      const rowId = String(row[idKey] ?? '')
      const selected = options.selectedId != null && rowId === String(options.selectedId)
      const tr = h('tr', {
        class: ${JSON.stringify(rowClass)} + (selected ? ' is-selected' : ''),
        'aria-selected': selected ? 'true' : undefined,
        onclick: options.onRowClick ? () => options.onRowClick?.(row) : undefined,
        style: { cursor: options.onRowClick ? 'pointer' : '' },
      },
        ...columns.map((c) => {
          const td = h('td', {
            class: ${JSON.stringify(cellClass)} + (c.numeric ? ' sure-num' : ''),
            ...(c.numeric ? { 'data-numeric': 'true' } : {}),
          })
          appendCell(td, row[c.name], c.emptyText ?? '\\u2014')
          return td
        }),
      )
      return tr
    }),
  )

  return h('table', { class: ${JSON.stringify(tableClass)} }, h('thead', null, head), body)
}

/** The columns this module was generated for. */
export const GENERATED_COLUMNS: ColumnSpec[] = ${JSON.stringify(
    fields.map((f) => ({ name: f.name, label: f.label, emptyText: '\\u2014' })),
    null,
    2,
  )}

export const GENERATED_FIELDS = ${JSON.stringify(fields, null, 2)}

export const CSS_CLASSES = ${JSON.stringify({ ...cc }, null, 2)} as const

export default renderTable
`
}

function isTreeTableDefinition(component: CatalogComponent): boolean {
  const cc = component.cssClasses ?? {}
  return component.name === 'tree-table'
    || (typeof cc.node === 'string' && typeof cc.toggle === 'string')
}

function isSplitLineEditorDefinition(component: CatalogComponent): boolean {
  const cc = component.cssClasses ?? {}
  return component.name === 'split-line-editor'
    || (typeof cc.debit === 'string' && typeof cc.credit === 'string')
}

function isApprovalBannerDefinition(component: CatalogComponent): boolean {
  const cc = component.cssClasses ?? {}
  return component.name === 'approval-banner'
    || (typeof cc.approve === 'string' && typeof cc.reject === 'string')
}

export function generateClientComponent(
  schema: SchemaInfo,
  options: ClientGenerateOptions,
): ClientComponentOutput {
  const component = options.componentDefinition ?? loadComponent(options.component)
  if (!component) {
    throw new Error(`Component "${options.component}" not found in catalog`)
  }
  // A menu takes its items from the caller, not from a table: the catalog
  // entry describes the control, the application describes the menu.
  if (isMenuComponent(component)) {
    const module = renderMenuModule(component)
    return { module, fields: [], cssClasses: { ...(component.cssClasses ?? {}) } }
  }
  const fields = buildClientFields(schema, options, component)
  let module: string
  if (isTreeTableDefinition(component)) {
    module = renderTreeTableModule(component, fields)
  } else if (isSplitLineEditorDefinition(component)) {
    module = renderSplitLineEditorModule(component, fields)
  } else if (isApprovalBannerDefinition(component)) {
    module = renderApprovalBannerModule(component)
  } else {
    module = isTableComponent(component)
      ? renderTableModule(component, fields)
      : renderModule(component, fields, options)
  }
  return {
    module,
    fields,
    cssClasses: { ...(component.cssClasses ?? {}) },
  }
}