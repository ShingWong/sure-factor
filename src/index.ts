// sure-factor — Catalog-aware code generation from database schemas
//
// Architecture:
//   catalog/types/       — Data type definitions (email, zip5, icd10, ...)
//   catalog/components/  — UI component templates (form, data-table, ...)
//   catalog/assets/      — Static assets (i18n, audio, themes, lookup data)
//   src/                 — Generator engine (introspect → match → generate)
//
// Public API
export { introspectSchema, introspectSchemaFromDdl, PostgresConnectionError } from './introspect.js'
export type { ColumnInfo, TableInfo, SchemaInfo, IndexInfo, IndexKind } from './introspect.js'

export { matchColumnToType, matchColumnToTypeSync, loadAllTypesSync, type TypeMatchResult } from './match.js'

export { generateForTier, type GenerationTier, type GenerateOptions } from './generate.js'
export {
  generateClientComponent,
  buildClientFields,
  type ClientGenerateOptions,
  type ClientComponentOutput,
  type ClientFieldSpec,
} from './generate-client.js'
export { generateStore, type StoreGenerationOptions, type GeneratedStoreOutput, type SyncDirection } from './generate-store.js'
export { sanitize, sanitizeInput, sanitizeOutput } from './sanitize.js'
export { renderFooter, escapeHtml, safeHref, FOOTER_CLASSES } from './footer.js'
export type { FooterOptions, FooterLink, FooterCredit } from './footer.js'
export { renderMarkdown } from './markdown.js'
export {
  validateHostAddress,
  normalizeHostAddressOptions,
  HOST_ADDRESS_FAMILIES,
  HOST_ADDRESS_MAX_LENGTH,
  HOST_ADDRESS_ERROR_DEFAULTS,
  type HostAddressFamily,
  type HostAddressOptions,
  type HostAddressErrorCode,
  type HostAddressResult,
} from './host-address.js'
export { toYaml, toJson, fromJson, toMarkdown, toXml, fromXml, convert } from './serialize.js'
export { formatCode, formatGeneratedOutput, formatGeneratedStoreOutput } from './format.js'
export type { FormattedOutput, FormattedStoreOutput } from './format.js'
export type { CatalogType, CatalogComponent, CatalogAsset, FieldOverrides } from './types.js'
export type {
  ComponentFamily,
  ComponentDataShape,
  ComponentData,
  ComponentPrint,
  ComponentFixture,
} from './types.js'
export {
  COMPONENT_FAMILIES,
  unpublishedBlocks,
  isDocumentPart,
  validateDocumentPart,
  assertValidDocumentPart,
  generateReportModule,
  type DocumentPartIssue,
} from './catalog.js'