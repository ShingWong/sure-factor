<!-- SPDX-License-Identifier: MIT -->
# Changelog

## [0.9.0] - 2026-12-18

### Added

- **`host-address` catalog type.** Explicit-selection-only syntactic validator
  for IPv4, IPv6 (RFC 4291/5952 including IPv4-mapped addresses) and RFC 1123
  hostnames, with strict defaults (`allowSingleLabel: false`, `allowBrackets:
  false`, `allowPort: false`, `normalizeOutput: "none"`), deterministic
  `HostAddressErrorCode` results, optional canonical normalization, and
  en/es/fr code-specific messages. No DNS or network I/O is performed.
- **Explicit type selection and field overrides.** `ColumnInfo.catalogType`,
  `catalogTypeOverrides` and `fieldOverrides` (help, placeholder, maxLength,
  hostAddress options) are accepted by both `generateForTier` and
  `generateClientComponent`, keyed by `"table.column"`. Scoped server
  generation ignores other-table keys; unknown keys/types and malformed
  overrides throw at generation time. `us-address` matching remains unchanged.
- **Client validation + parity.** Generated form modules inline the
  dependency-free validator, export `validateFormDetailed()` (code + localized
  message) while keeping `validateForm()` message-only, and canonicalize
  host-address values in `sanitizeForm()` when requested. Server Zod routes
  use the same validator via `sure-factor/host-address` `.superRefine()` with
  optional-empty parity for nullable columns.
- **UI metadata + help precedence.** Catalog `ui` metadata propagates
  `inputmode`, `autocapitalize`, `autocomplete` and `spellcheck` to client and
  server templates. Help precedence is override > column comment > catalog
  preset with no em-dash concatenation; present `help: ""` suppresses help and
  its `aria-describedby` reference. `FieldSpec.help` is now optional and
  `FieldSpec` gains hostAddress/input metadata fields.

### Changed

- Catalog count: 22 types (was 21). Generated client form modules now include
  the inlined host-address validator (fixed boilerplate ~33 KB).
- `validateFormDetailed()` adds `code`/`message` result shape; existing
  `validateForm()` callers remain compatible.

## [0.8.4] - 2026-12-18

### Added

- **Client-target form layouts.** Generated `renderForm` modules accept additive
  `layout: 'stack' | 'grid' | 'inline'` and `hideTitle?: boolean` options.
  `inline` suppresses the visible `<h2>` while keeping `aria-label` on the
  `<form>`; `grid` emits `sure-form--grid`; omitting both keeps the exact 0.8.3
  stack DOM and behaviour. `FieldSpec` gains `span?: 1 | 2 | 'full'` (full and
  textarea fields receive `sure-form__field--wide`) and
  `inputMode?: 'decimal' | 'numeric' | 'search'` (passed as `inputmode`;
  `decimal` also appends `sure-num` for right-aligned tabular input).
- **Numeric table columns.** `ColumnSpec` gains `numeric?: boolean` on the
  generated `data-table` renderer; numeric headers and cells receive `sure-num`
  and body cells set `data-numeric="true"` for right-aligned tabular numerals.
- **Compatibility.** Both changes are opt-in/additive: default generated forms
  and tables from 0.8.3 emit identical classes, titles and behavior. The
  sure-ui dependency range now admits the 0.6.0 opt-in `query-bar`/`sheet`
  families (`>=0.3.6 <0.7.0`).

## [0.8.3] - 2026-12-17

### Fixed

- **Generated menu SVG icons use an explicit safe allowlist.** The generated
  `horizontal-icon-menu` module now verifies the SVG namespace, keeps only
  safe geometry elements (`svg`, `g`, `path`, `rect`, `circle`, `ellipse`,
  `line`, `polyline`, `polygon`, `title`, `desc`) and safe presentation
  attributes, and removes elements such as `style`, `use`, `image`, `a`,
  `foreignObject`, `animate*` and `script`. It strips `id`, `style`, `href`,
  `xlink:href`, `on*` and attribute values containing control-obfuscated URL
  schemes, CSS functions, `@import` or path traversal. The emitted scheme
  regex now carries `/^\s*/` instead of collapsing to `/^s*/` in the template
  literal.
- **`split-line-editor` supports opt-in exact rational fractions.** Passing
  `allowRationals: true` to `splitTotals` (or `renderSplitLineEditor`, which
  forwards it) sums valid `"num/denom"` amounts as reduced `BigInt` rationals
  alongside decimal lines converted to exact minor-unit fractions, balances on
  exact zero difference, and formats totals with half-away-from-zero rounding
  without displaying `-0.00`. Zero denominators, negative or malformed
  fractions and over-length components fail closed. The default
  (`allowRationals` omitted or `false`) and `parseDecimalToMinor` remain
  unchanged and still reject `/`.

## 0.8.2

- `split-line-editor` now emits a `--submitLabel` option (and defaults to the
  catalog component's `submitLabel.en` instead of a hard-coded `Post`), so
  consumers such as draft-saving forms can label their submit action honestly.



All notable changes to this package are documented here.
This project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.8.1] - 2026-12-15

### Fixed

- **`split-line-editor` uses exact decimal arithmetic.** The generated client
  now parses amounts as decimal strings into exact `BigInt` minor units instead
  of IEEE-754 `Math.round(Number(text) * 100)`. `1.005` parses exactly at three
  decimals (so `1.005 + 1.005 = 2.01` balances), sums above
  `Number.MAX_SAFE_INTEGER` stay exact, 3-decimal currencies (`KWD`/`BHD`) no
  longer show false balance, and malformed or over-precision input fails
  closed (submit stays disabled, `splitTotals` reports `valid: false` with
  deterministic `errors`) instead of rounding or becoming zero. Currency
  minor units come from ISO 4217 (`decimals`/`scu` override), and the module
  exports `parseDecimalToMinor`, `formatMinor`, `decimalsForCurrency` and
  `resolveDecimals`. `SplitTotals` carries exact `*Minor` `BigInt` totals,
  fixed-scale decimal strings, `valid` and `errors`.
- **Auth screens are forms, not tables.** `auth-login`, `auth-register` and
  `auth-reset-password` declare a `header` CSS class, which the table heuristic
  treated as a table role. Both the client and server targets now require a
  `row` or `cell` class to classify a component as a table, so auth entries
  generate the form renderer/template while `data-table` remains a table.
- Generated client modules now carry an `SPDX-License-Identifier: MIT` header.

## [0.8.0] - 2026-12-15

### Added — accounting types and contributed generic components

- Added accounting catalog types: `money-minor` (signed integer minor units),
  `iso-currency` (ISO 4217 code), `account-code`, `fiscal-period` and
  `journal-ref`, each with match rules, tiered validation/sanitisation and
  en/es/fr hints.
- `generateClientComponent` accepts `componentDefinition` alongside
  `generateForTier`, so generic entries hosted in `sure-store/components/` can
  be generated without forking them into this catalog.
- Added renderers for `tree-table` (hierarchical rows, toggles, numeric cells),
  `split-line-editor` (balanced debit/credit grid) and `approval-banner`
  (approve/reject actions), with server templates and composed sure-ui styles.
- Upgraded the tested `@shing.wong/sure-ui` dependency to `^0.5.0` (adds the
  shared safe DOM factory, `.sure-num` and `.sure-tree-table__*`).
- A fixture alone no longer classifies an entry as a document part.

### Security

- The generated menu no longer assigns caller-supplied SVG through
  `innerHTML`; it parses the SVG as XML, strips active content, and appends
  the resulting node.

## [0.7.0] - 2026-12-06

### Added — additive `SchemaInfo.indexes`

- `SchemaInfo` now carries an optional `indexes?: IndexInfo[]`. Each entry has
  `name`, `table`, `columns`, optional `unique`, and an optional `kind` of
  `btree`, `partial`, `expression` or `fts`. The field is additive and optional:
  existing caller-built schemas and consumers that ignore it remain valid.
- `introspectSchemaFromDdl()` reads `CREATE [UNIQUE] INDEX … ON … [(…)]
  [WHERE …]`, including quoted and schema-qualified names, expression indexes,
  and ordering/collation details on bare columns. It also reads
  `CREATE VIRTUAL TABLE … USING fts5(…)` as a `fts` index whose `table` is the
  declared `content=` table.
- `introspectSchema()` reads the same shapes from PostgreSQL via
  `pg_get_indexdef()`, so live and DDL introspection share one parser. Index
  methods the module does not classify (for example `GIN` or `hash`) leave
  `kind` absent rather than guessing.

## [0.6.3] - 2026-12-01

### Added — menu shortcut contract

- `horizontal-icon-menu` items accept an optional, display-only `shortcut`
  (for example `Ctrl+Shift+C`). The generated menu names the control
  `"<Description> (<Shortcut>)"` on both `title` and `aria-label`; without a
  shortcut the name is unchanged. The shortcut is never parsed and binds no
  key.
- The generated module exports `menuLabel(base, shortcut?, badge?)` and
  `setMenuShortcut(root, id, shortcut)`. A live shortcut update preserves the
  current badge, and `setMenuBadge` preserves the current shortcut, so the
  combined form is `"<Description> (<Shortcut>) (<N> new)"`.

## [Unreleased]

### Changed — strict guard grammar (slated for 0.6.2; version not bumped here)

- Guard validation now follows the closed scope grammar locked for
  sure-document: `.field` / `row.field` / `rows.field` (row scope, requires an
  active row context — `data.shape` `rows`/`series`), `@field` / `root.field`
  (root scope), `totals.field` (server totals), raw numeric literals,
  aggregates `sum:` / `sub:` / `mul:` / `div:` / `avg:` with comma-separated
  operands (`rows.amount` is a valid array-range operand; `count` is a tolerated
  legacy alias), and `ifpresent:Condition->Then`.
- Removed the `P:` and `F:` forms. A bare identifier, an unknown namespace, or a
  row-scoped token with no active row context now fails closed with the new
  `SCOPE_INVALID` validation issue naming the offending token — sure-factor's
  mirror of sure-document's `E_SCOPE_INVALID`. `UNKNOWN_PROJECTION`,
  `GUARD_WITHOUT_PROJECTION`, `BAD_FAMILY`, `BAD_SHAPE` and `BAD_FIXTURE` are
  unchanged.
- The five published sure-store entries stay valid: their legacy `sum(...)`,
  `count(...)` and `ifpresent(...)` call forms and `record.*` / `rows.*` bindings
  are still accepted, and a test replays each entry's exact guards.

### Changed

- Bumped `@shing.wong/sure-ui` to `^0.3.6` (publishes the `document` and
  `figure` blocks) and refreshed `package-lock.json`.
- Enabled the document-part `sure_ui` block check. `unpublishedBlocks` (exported
  from the package root) validates every report entry's declared blocks against
  the installed sure-ui `COMPONENTS`, so `document`/`figure` now pass and an
  unpublished block fails loudly instead of being deferred. This completes the
  follow-up to the 0.6.0 catalog schema extension. The `form` + `buttons`
  template class-coverage guard is unchanged.

## [0.6.0] - 2026-11-19

### Added — catalog schema extension (document parts)

- `CatalogComponent` gains five optional keys for **report entries**: `family`
  (`structure | data | figure`), `data` (`entity`, `projection`, `shape`),
  `print` (`keepTogether`, `breakBefore`, `repeatHeader` and pass-through print
  declarations), `guards` (strings) and `fixture` (synthetic `input`/`expect`).
  These are data, not a second registry: the catalog stays a sure-factor
  `CatalogComponent`, and sure-store hosts the document-part entries.
- `isDocumentPart`, `validateDocumentPart`, `assertValidDocumentPart`,
  `generateReportModule` and `COMPONENT_FAMILIES` are exported from the package
  root. `generateReportModule` emits the dependency-free report contract
  (`CSS_CLASSES`, `REPORT`, `PROJECTION`, `GUARDS`, `STYLE_BLOCKS`) consumed by
  sure-document's renderer; no markup or sure-ui styles are generated here.

### Fixed — guard drift

- A guard that references a projection the entry never declared now **fails
  loudly** at validation/generation time with an error naming the guard, the
  unknown projection and the declared `data.projection`. `P:` parameters,
  function names and computed namespaces such as `totals` are not mistaken for
  projections. Guards without a `data.projection` are rejected too.

### Notes

- **The class-coverage guard was not weakened.** A report entry is a document
  part semantically, but the template generator still emits a `sure-form`
  wrapper and a `btn-primary` submit for every component; report entries keep
  declaring `form` and `buttons` in `sure_ui`.
- Deferred until sure-ui ships the `document` and `figure` blocks: validating
  report entries' `sure_ui` against the installed `COMPONENTS`. `sure-ui`
  0.3.5 has neither block, so the registry test deliberately does not check
  them (named `TODO(sure-ui-blocks)` in `src/registry.test.ts`).

## [0.5.3] - 2026-10-23

### Fixed

- **Columns whose names begin with a constraint keyword were dropped.** The
  table-constraint filter compared with `startsWith`, so `checking_name`,
  `checking_last4` and `checking_route` were read as `CHECK` constraints and
  silently discarded — in a payments schema, exactly the columns you cannot
  lose. The same trap sat on `CONSTRAINT`, `UNIQUE` and `EXCLUDE`.

  Constraint detection now requires the keyword as a whole word (`CHECK (` for
  the check clause), so a column named `checking_*` or `unique_code` parses
  normally.

## [0.5.2] - 2026-10-23

### Fixed

- **A plain text column submitted as an empty string.** The catalog's `text`
  type ends its sanitise recipe with `slice(0, maxLength)`; the emitted step
  passed the literal token `maxLength` to `String.prototype.slice`, which
  coerces to `NaN` and therefore to `0` — so any field whose catalog type
  declares no `maxLength` was blanked on submit. Found in a real application
  where every free-text field (`insurance_comp_1`, `customer_address`, …)
  vanished on save, and the browser's own submit path silently produced `''`.

  The bound is now resolved before the step runs: the token maps to the
  field's `maxLength`, and an unbounded or unparseable value leaves the string
  alone instead of truncating it.

## [0.5.1] - 2026-10-23

### Fixed — the generated UI now matches the schema it came from

Six defects found while building a real application (sun-portal) from a real
DDL file. Each one produced output that compiled, passed the existing tests,
and was wrong in the browser.

- **A `--` comment inside a table body was parsed as a column.** A comment
  containing a parenthesis swallowed the column after it, because the block
  scanner balances parens. Comments (`-- …` and `/* … */`) are now stripped
  before parsing, with string literals and quoted identifiers left intact, so
  a commented-out statement is ignored too.

- **A catalog rule's `data_type` clause was ignored once the column name
  matched.** `date-us` (MM/DD/YYYY text) attached itself to `TIMESTAMPTZ`
  columns whose name contains "date", and any phone-named column claimed the
  narrow US-phone rule regardless of width. A branch that names a `data_type`
  must now satisfy it; `varchar(N)` is read as "fits N characters", and
  `data_type = 'date'` — which `date-iso` relies on — is honoured at last.

- **`credit-card`'s `%cc%` rule matched `account` and `acct`.** An account
  number or a prior-balance amount became a 13–19 digit card field. Card
  columns are now matched by name (`%card%`, `%credit%`, `%cc_num%`,
  `cc_%`).

- **Every control rendered as `type="text"`.** `inputTypeForColumn()` existed
  but was dead code: money, counts and dates were plain text boxes, and a
  `CHECK (x IN (…))` enumeration had no way to become a select. Field specs now
  carry `inputType` (number, date, email, password, tel) and `options`, and the
  emitted renderer uses both.

- **The control never received its catalog class.** `sure-form__input` was
  declared in `CSS_CLASSES` and interpolated nowhere, so any theme rule scoped
  to the component silently missed. Controls now carry the class from the
  catalog's `cssClasses`.

- **`COMMENT ON COLUMN` was unused.** Labels were the mechanical snake_case
  derivation, so `mvr` rendered as "Mvr". A column comment now supplies the
  label (first line) and help text (the rest).

### Changed

- `matchColumnToTypeSync` / `matchColumnToType` scoring: see the `data_type`
  fix above. A real `DATE` column now matches `date-iso` rather than
  `date-us`; a bare column name still matches a rule that also declares a type
  (the type is unconfirmable without a `ColumnInfo`), but a type-only rule no
  longer matches a bare name.

- `ColumnInfo` gained optional `comment` and `enumValues` fields.

- `ClientFieldSpec` gained `inputType` and `options`.

## [0.2.0] - 2026-09-28

### Security

- **`sanitizeOutput(value, true)` is no longer a pass-through.** When `richText`
  was true the value was returned verbatim, disabling all sanitisation. The
  function is exported from the package root and had no internal callers, so
  nothing enforced the "already-safe HTML" contract it assumed; any caller
  passing untrusted text was a direct XSS vector.

  Rich text is now filtered against a tag and attribute allowlist. Disallowed
  elements are dropped while their inner text is kept, raw-text elements
  (`script`, `style`, `textarea`, `title`) are dropped with their body, all
  `on*` handlers are stripped, and `javascript:`, `data:` and `vbscript:` URLs
  are rejected. Safe markup such as `<p>hi <strong>there</strong></p>` is
  unchanged.

  **Breaking for callers** that passed pre-sanitised HTML containing elements
  outside the allowlist. `table`, `img`, `form`, `input`, `select`, `button`
  and `video` are **not** currently permitted. Review those call sites, or
  sanitize with an allowlist that matches your needs.

- **Code injection in generated store files.** `generateStore` interpolated a
  caller-supplied `apiPath` into both single-quoted string literals and template
  literals using one escaper that escaped quotes and backticks but not `$` or
  `{`. An `apiPath` of `/api/${require("fs")}` became live interpolation in the
  generated file, injecting arbitrary code into a consumer's bundle. Escaping is
  now context-specific.

### Fixed

- **`parseYaml` silently dropped all but the first item of every object-style
  array.** Six of the fourteen shipped catalog components lost data:
  `crud-resource.yaml` declared 7 columns and kept 2, and `auth-login.yaml`
  parsed to just `email` with `password` dropped. Nothing failed loudly and the
  existing 128 tests all passed. The open array is now tracked with an
  indent-scoped stack, which also handles a block array nested inside an array
  item.

- **`introspectSchemaFromDdl` truncated every multi-column table.** The non-greedy
  `([\s\S]*?)\)` stopped at the first `)`, normally inside `VARCHAR(255)` or
  `DEFAULT NOW()`. Replaced with balanced-paren scanning, plus top-level comma
  splitting so `DECIMAL(10, 2)` stays intact.

- **`introspectSchemaFromDdl` skipped quoted identifiers.** `CREATE TABLE "User"`
  and names containing spaces (`"user data"`) were not matched. Quoted and
  schema-qualified identifiers are now handled, and a trailing semicolon is
  optional.

- **`slice` could wipe a value or emit malformed Unicode.** Non-finite bounds
  turned `'hello'.slice(0, NaN)` into `''`, silently blanking the input.
  Truncating at `maxLength` could also split a surrogate pair. Both are now
  rejected and repaired respectively.

- **`normalize` threw `RangeError` on an unknown form.** The form originates in
  free-form catalog or config text, so a typo such as `NFKC1` crashed the
  pipeline. It now falls back to NFKC and warns.

- **Anti-spoofing filter had gaps.** The bidi override and embedding set was a
  hand-listed subset that omitted `U+202A`-`U+202C`, the deprecated
  `U+206A`-`U+206F` range, and `U+061C`/`U+200E`/`U+200F`; the C1 control range
  was not stripped at all. An invisible direction-changing character could
  still reorder rendered text.

- **Silent failures in `formatCode`.** A broken Prettier install was
  indistinguishable from unparsable input, and the resolved module was cached
  rather than the in-flight promise, so a failed import re-ran on every call.
  The two failure modes are now distinct, the fallback warns, and the import is
  memoized.

- **Ignored sanitize steps failed open.** A mistyped step silently disabled that
  transformation with no signal. The documented skip behaviour is unchanged, but
  it now warns.

### Added

- **`introspectSchema` is implemented.** It was a stub that always threw
  "Not implemented yet" while silently discarding its `connectionString` and
  `schemas` arguments. It now queries `information_schema` for tables, columns
  and primary/foreign key constraints, honours the `schemas` argument via a bound
  parameter, validates its inputs, and accepts an injected client for testing.

- **`pg` is a regular dependency**, so live introspection works without a manual
  install. Previously it would have required `npm install pg`.

- **`introspectSchemaFromDdl` and `PostgresConnectionError` are exported from the
  package root.** `introspectSchemaFromDdl` was unreachable from the entry
  point, leaving consumers without a database connection no usable entry point.

### Changed

- **Generated string literals now use double quotes.** `esc` switched from
  hand-rolled escaping to `JSON.stringify`, so emitted literals are
  double-quoted where they were previously single-quoted. Semantically
  equivalent; tests asserting the old output were updated.

- **Declared `engines.node >= 20`**, matching what ES2022 output and the
  dependency set already required but did not state.

- **Test artifacts are no longer emitted into `dist`.** `tsc` previously
  compiled test files into the build output (48 files). A separate
  `tsconfig.build.json` handles this for the emit step only, so `npm run lint`
  still typechecks every test file.

- **Unit and end-to-end tests are separated by directory.** `test:e2e` previously
  ran the entire suite with longer timeouts rather than only the browser-backed
  tests, because its vitest config set no `include`. `test:unit` now excludes
  `src/e2e/**` and `test:e2e` includes it; `npm test` runs both.

- **Added an `npm run verify` script** covering lint, build, test and package
  export resolution, plus a GitHub Actions workflow that runs it on push and pull
  request.

### Removed

- **Removed `src/visual-e2e.test.ts`.** It was tooling for a cross-project
  workflow rather than a test of this package, driving a browser through the
  `agentic-web-testing` MCP server spawned from a hardcoded absolute path to a
  different repository. It could not pass in this checkout and had been failing
  in the default run since the initial commit.

## [0.1.1] - 2026-04-05

- Repaired `.gitignore` and completed `.npmignore`.
- Exposed sync matchers on the root barrel; scoped README imports.
- Renamed the package to `@shing.wong/sure-factor`.
- Emit Node-resolvable ESM specifiers.

## [0.1.0]

- Initial release.

## [0.5.10] - 2026-11-19

Republished 0.5.9, whose staged publish lapsed before approval (npm discards a
staged package after seven days). The contents are identical.
