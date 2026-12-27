// SPDX-License-Identifier: MIT
/**
 * Shared resolution for generation options: explicit catalog selection,
 * field overrides, locale fallback, effective help/placeholder/maxLength and
 * host-address options. Both client and server generators consume this so the
 * two targets cannot drift.
 */
import type { SchemaInfo, TableInfo } from './introspect.js'
import type { CatalogType, FieldOverrides, TypeHints } from './types.js'
import { normalizeHostAddressOptions, HOST_ADDRESS_MAX_LENGTH } from './host-address.js'
import type { HostAddressOptions } from './host-address.js'

export type Locale = 'en' | 'es' | 'fr'

export function normalizeLocale(locale?: string): Locale {
  return locale === 'es' || locale === 'fr' ? locale : 'en'
}

export function parseColumnComment(comment: string | null | undefined): { label: string | null; help: string | null } {
  if (!comment) return { label: null, help: null }
  const lines = comment.split('\n').map((line) => line.trim())
  const label = lines[0] && lines[0] !== '' ? lines[0] : null
  const help = lines.slice(1).filter((line) => line !== '' && !/^group\s*:/i.test(line)).join(' ').trim()
  return { label, help: help === '' ? null : help }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export interface GenerationConfigOptions {
  tier: 'vibe' | 'prototype' | 'production'
  locale?: string
  catalogTypeOverrides?: Record<string, string>
  fieldOverrides?: Record<string, FieldOverrides>
}

export interface ResolvedField {
  type: CatalogType
  /** Effective resolved help (override > column comment > preset). */
  help: string
  /** Effective resolved placeholder (override > preset). */
  placeholder: string
  /** Effective validation maxLength; null means unbounded. */
  maxLength: number | null
  /** Localized error hints (including host-address code map when present). */
  hintsError: TypeHints['error']
  /** Resolved host-address options, only for host-address fields. */
  hostAddress?: HostAddressOptions
  /** True when the field is host-address (explicit type or selected by override). */
  isHostAddress: boolean
}

const OVERRIDE_KEYS = new Set(['help', 'placeholder', 'maxLength', 'hostAddress'])
const HOST_OPTION_KEYS = new Set(['allow', 'allowSingleLabel', 'allowBrackets', 'allowPort', 'normalizeOutput', 'maxLength'])

function parseOverrideKey(key: string): { table: string; column: string } {
  const dot = key.indexOf('.')
  if (dot <= 0 || dot === key.length - 1 || key.indexOf('.', dot + 1) !== -1) {
    throw new Error(`Invalid override key "${key}"; expected "table.column"`)
  }
  return { table: key.slice(0, dot), column: key.slice(dot + 1) }
}

function validateFieldOverride(key: string, raw: unknown): FieldOverrides {
  if (!isPlainRecord(raw)) throw new Error(`fieldOverrides["${key}"] must be an object`)
  for (const prop of Object.keys(raw)) {
    if (!OVERRIDE_KEYS.has(prop)) {
      throw new Error(`Unknown field override option "${prop}" for "${key}"`)
    }
  }
  const override = raw as FieldOverrides
  if (override.maxLength !== undefined && override.maxLength !== null) {
    if (typeof override.maxLength !== 'number' || !Number.isFinite(override.maxLength)
      || !Number.isInteger(override.maxLength) || override.maxLength <= 0) {
      throw new Error(`fieldOverrides["${key}"].maxLength must be a positive integer or null`)
    }
  }
  if (override.hostAddress !== undefined) {
    if (!isPlainRecord(override.hostAddress)) {
      throw new Error(`fieldOverrides["${key}"].hostAddress must be an object`)
    }
    for (const prop of Object.keys(override.hostAddress)) {
      if (!HOST_OPTION_KEYS.has(prop)) {
        throw new Error(`Unknown hostAddress option "${prop}" for "${key}"`)
      }
    }
    normalizeHostAddressOptions(override.hostAddress)
    if (override.maxLength !== undefined && override.hostAddress.maxLength !== undefined
      && override.maxLength !== override.hostAddress.maxLength) {
      throw new Error(`Conflicting maxLength values for "${key}": FieldOverrides.maxLength (${String(override.maxLength)}) and hostAddress.maxLength (${String(override.hostAddress.maxLength)})`)
    }
  }
  return override
}

export class GenerationConfig {
  private readonly schema: SchemaInfo
  private readonly options: GenerationConfigOptions
  private readonly allTypes: CatalogType[]
  private readonly typesByName: Map<string, CatalogType>
  private readonly catalogTypeOverrides = new Map<string, string>()
  private readonly fieldOverrides = new Map<string, FieldOverrides>()
  readonly locale: Locale

  constructor(
    schema: SchemaInfo,
    options: GenerationConfigOptions,
    allTypes: CatalogType[],
    private readonly scopeTable?: string,
  ) {
    this.schema = schema
    this.options = options
    this.allTypes = allTypes
    this.typesByName = new Map(allTypes.map((type) => [type.name, type]))
    this.locale = normalizeLocale(options.locale)

    // Validate explicit ColumnInfo.catalogType. In a scoped generation this
    // still validates metadata on the schema; override-map keys for other
    // tables remain ignored below.
    for (const table of this.schema.tables) {
      for (const column of table.columns) {
        if (column.catalogType !== undefined) this.requireType(column.catalogType, `column ${table.tableName}.${column.columnName}`)
      }
    }

    const catalogMap = options.catalogTypeOverrides ?? {}
    if (!isPlainRecord(catalogMap)) throw new Error('catalogTypeOverrides must be an object keyed by "table.column"')
    for (const [key, typeName] of Object.entries(catalogMap)) {
      const parsed = parseOverrideKey(key)
      if (this.scopeTable !== undefined && parsed.table !== this.scopeTable) continue
      this.requireColumn(parsed.table, parsed.column, `catalogTypeOverrides["${key}"]`)
      if (typeof typeName !== 'string' || typeName === '') {
        throw new Error(`catalogTypeOverrides["${key}"] must name a catalog type`)
      }
      this.requireType(typeName, `catalogTypeOverrides["${key}"]`)
      this.catalogTypeOverrides.set(key, typeName)
    }

    const fieldMap = options.fieldOverrides ?? {}
    if (!isPlainRecord(fieldMap)) throw new Error('fieldOverrides must be an object keyed by "table.column"')
    for (const [key, raw] of Object.entries(fieldMap)) {
      const parsed = parseOverrideKey(key)
      if (this.scopeTable !== undefined && parsed.table !== this.scopeTable) continue
      this.requireColumn(parsed.table, parsed.column, `fieldOverrides["${key}"]`)
      const validated = validateFieldOverride(key, raw)
      this.fieldOverrides.set(key, validated)
    }
  }

  private tablesInScope(): TableInfo[] {
    return this.scopeTable === undefined
      ? this.schema.tables
      : this.schema.tables.filter((table) => table.tableName === this.scopeTable)
  }

  private requireType(typeName: string, context: string): CatalogType {
    const type = this.typesByName.get(typeName)
    if (!type) throw new Error(`Unknown catalog type "${typeName}" in ${context}`)
    return type
  }

  private requireColumn(tableName: string, columnName: string, context: string): void {
    const table = this.schema.tables.find((candidate) => candidate.tableName === tableName)
    if (!table || !table.columns.some((column) => column.columnName === columnName)) {
      throw new Error(`Unknown column "${tableName}.${columnName}" in ${context}`)
    }
  }

  resolveType(tableName: string, column: import('./introspect.js').ColumnInfo, fallbackMatcher: () => CatalogType | null): CatalogType | null {
    const key = `${tableName}.${column.columnName}`
    const explicitName = this.catalogTypeOverrides.get(key) ?? column.catalogType
    if (explicitName !== undefined) return this.requireType(explicitName, `field ${key}`)
    return fallbackMatcher()
  }

  resolveField(tableName: string, column: import('./introspect.js').ColumnInfo, type: CatalogType): ResolvedField {
    const key = `${tableName}.${column.columnName}`
    const override = this.fieldOverrides.get(key)
    const hints = type.hints?.[this.locale] ?? type.hints?.en ?? {}
    const fromComment = parseColumnComment(column.comment)
    const help = override?.help !== undefined
      ? override.help
      : fromComment.help !== null
        ? fromComment.help
        : (hints.help ?? '')
    const placeholder = override?.placeholder !== undefined
      ? override.placeholder
      : (hints.placeholder ?? '')
    const isHostAddress = type.name === 'host-address'
    let maxLength: number | null = type.validation?.maxLength ?? null
    let hostAddress: HostAddressOptions | undefined

    if (override?.maxLength !== undefined) {
      maxLength = override.maxLength === null ? null : override.maxLength
    }

    if (isHostAddress) {
      const rawOptions = override?.hostAddress
      const normalized = normalizeHostAddressOptions(rawOptions)
      const resolvedHost: HostAddressOptions = {}
      if (rawOptions !== undefined) {
        if (rawOptions.allow !== undefined) resolvedHost.allow = [...normalized.allow]
        if (rawOptions.allowSingleLabel !== undefined) resolvedHost.allowSingleLabel = normalized.allowSingleLabel
        if (rawOptions.allowBrackets !== undefined) resolvedHost.allowBrackets = normalized.allowBrackets
        if (rawOptions.allowPort !== undefined) resolvedHost.allowPort = normalized.allowPort
        if (rawOptions.normalizeOutput !== undefined) resolvedHost.normalizeOutput = normalized.normalizeOutput
        if (rawOptions.maxLength !== undefined) resolvedHost.maxLength = normalized.maxLength
      }
      if (override?.maxLength !== undefined) {
        if (override.maxLength !== null) {
          resolvedHost.maxLength = Math.min(override.maxLength, HOST_ADDRESS_MAX_LENGTH)
          maxLength = resolvedHost.maxLength
        } else {
          maxLength = null
        }
      } else if (rawOptions?.maxLength !== undefined) {
        maxLength = normalized.maxLength ?? null
      }
      hostAddress = Object.keys(resolvedHost).length > 0 ? resolvedHost : undefined
    }

    return {
      type,
      help,
      placeholder,
      maxLength,
      hintsError: hints.error,
      ...(hostAddress !== undefined ? { hostAddress } : {}),
      isHostAddress,
    }
  }
}
