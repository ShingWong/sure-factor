<!-- SPDX-License-Identifier: MIT -->
# sure-factor — invariant spec

> Status: specified
> Owner: sure-factor owner-agent · Version: 0.9.0 · License: MIT
> Depends on: `@shing.wong/sure-ui` `>=0.3.6 <0.7.0` (tested 0.5.0), Node `>=20`,
> `express`, `zod` and `sure-state` (consumer-provided by generated artifacts),
> `pg` and `prettier` (runtime dependencies of this package)
> Consumers: sure-mail settings, management console, sun-portal, plugin admin
> Brain: `sure-factor` (`positronic_* --dir <sure-factor checkout>`)

Machine-readable companion: [`../spec/invariants.yaml`](../spec/invariants.yaml).
When this document and the YAML disagree, the YAML is canonical.

## 1. Purpose

`sure-factor` turns a SQL schema into generated UI, validation, sanitization,
i18n, stores and clients. This spec fixes the properties that make that
transformation safe to consume: the same inputs must produce the same bytes, an
unsupported type fails instead of becoming a text box, server and client agree
on validation and sanitization, every visible string is translated, the output
uses the published `sure-ui` contract, the catalog stays domain-neutral, every
artifact is traceable, and every generated component kind has executable
evidence. It is deliberately narrower than the README: a claim is only part of
this spec when it has an invariant ID and a named failure mode.

## 2. Non-goals

`sure-factor` must never become:

- a product application, a CMS, or a place to store customer schemas, pricing,
  product names, private workflows or vendor-specific UI;
- a UI framework, a component runtime or a replacement for `sure-ui`;
- a database migration tool, an ORM, or a query builder;
- a validator or sanitizer that guesses. An unsupported type, missing rule or
  missing translation is an error, never a silent fallback;
- a package that vendors `sure-ui` CSS or copies its class names into a private
  palette;
- a generator that emits a framework component (React, Vue, Svelte, Angular) or
  invents a runtime dependency in generated client code;
- a serializer that claims lossless XML or Markdown round-trips;
- a source of truth for report/document entries owned by `sure-store`. This
  package validates and emits the contract; it does not host the report catalog.

## 3. Owned state / forbidden state

| State | Owner | Notes |
|---|---|---|
| `catalog/types/*.yaml` | this part | single source of truth for types, tiers, validation, sanitation and hints |
| `catalog/components/*.yaml` | this part | generic component contracts only; no product entries |
| `catalog/assets/{i18n,audio,data}` | this part | static, reviewed data; no secrets or real PII |
| Generated artifacts (`routes`, `template`, `styles`, `scripts`, `notifications`, `validation`, `sanitization`, client modules, stores, report modules) | this part | generated, never hand-edited by consumers |
| `sure_ui` block list, class names, themes, `notifications.js` | `sure-ui` | must not be copied, renamed or vendored here |
| `sure-state` store API (`createEntityStore`) | `sure-state` | generated stores consume it; no local fork |
| Consumer DDL, schemas, column comments, product strings | consumer | must never be committed to this catalog |
| Product domain definitions, pricing, private schemas | forbidden | a catalog entry that needs one is out of scope |
| `.positronic/` | brain runtime | ignored, never committed, not product state |

## 4. Public contracts

| Contract | Version | Shape | Consumers |
|---|---|---|---|
| `introspectSchema` / `introspectSchemaFromDdl` | 0.6.x | `SchemaInfo` (`tables[]`, `columns[]`) | sure-mail, console, sun-portal |
| `matchColumnToTypeSync` | 0.6.x | `TypeMatchResult \| null` | all generators |
| `generateForTier` | 0.6.x | `GeneratedOutput` (`routes`, `template`, `i18n`, `styles`, `scripts`, `notifications`, `validation`, `sanitization`) | server targets |
| `generateClientComponent` | 0.6.x | `ClientComponentOutput` (`module`, `fields`, `cssClasses`) | management console, plugin admin |
| `generateStore` | 0.6.x | `GeneratedStoreOutput` (`interfaceCode`, `apiCode`, `storeCode`, `fullCode`) | sure-state consumers |
| `sanitize` / `sanitizeInput` / `sanitizeOutput` | 0.6.x | `string -> string` | all generated code |
| `convert` / `toYaml` / `toJson` / `fromJson` / `toXml` / `fromXml` / `toMarkdown` | 0.6.x | text formats | catalog export, docs |
| `formatGeneratedOutput` / `formatGeneratedStoreOutput` | 0.6.x | formatted generated output | publishing pipeline |
| Catalog YAML schema (including document-part keys) | 0.8 | `CatalogType`, `CatalogComponent` | sure-store report entries |
| Package subpath exports | 0.9.0 | 9 subpaths (`root`, `introspect`, `generate`, `generate-store`, `sanitize`, `serialize`, `format`, `generate-client`, `host-address`) | npm consumers |
| Generated artifact header | target 1 | `@sure-factor` JSON comment | consumers, CI, audits |

### Error taxonomy

The target taxonomy is stable and machine-readable. The current implementation
mostly throws prose messages; `PostgresConnectionError` and
`PrettierUnavailableError` are the named exceptions. `OPEN-SURE-FACTOR-014`
tracks the gap.

| Code | Trigger | Current state |
|---|---|---|
| `COMPONENT_NOT_FOUND` | unknown component name | prose `Error` |
| `TABLE_NOT_FOUND` | unknown `tableName` or `resource` | prose `Error` |
| `RESOURCE_CONFLICT` | `tableName` and `resource` disagree | prose `Error` |
| `THEME_UNKNOWN` | unknown sure-ui theme | `compose()` throws `unknown theme` |
| `DOCUMENT_PART_INVALID` | invalid family/shape/guard/fixture | `Error("Invalid document part: …")` with issue codes below |
| `BAD_FAMILY`, `BAD_SHAPE`, `GUARD_WITHOUT_PROJECTION`, `UNKNOWN_PROJECTION`, `BAD_FIXTURE`, `SCOPE_INVALID` | document-part issue subcodes | implemented |
| `TYPE_UNMATCHED` | no catalog type matches a column | not implemented; falls back to `text` |
| `CAPABILITY_UNSUPPORTED` | matched type lacks a required tier capability | not implemented |
| `I18N_LOCALE_UNSUPPORTED` | locale not defined for the tier | not implemented; empty map |
| `I18N_KEY_MISSING` | template key absent from the locale | not implemented |
| `SANITIZE_STEP_UNKNOWN` | unknown pipeline step | not implemented; warns and skips |
| `VALIDATION_INVALID` | malformed catalog regex or rule | server throws, client fails open |
| `SERIALIZE_PARSE_FAILED` | invalid YAML/JSON/XML input | JSON/XML throw; YAML returns `{}` |
| `SERIALIZE_CYCLE` | cyclic input to a serializer | not implemented |
| `SERIALIZE_FORMAT_UNSUPPORTED` | unknown format name | prose `Error` |
| `PRETTIER_UNAVAILABLE` | Prettier cannot load | `PrettierUnavailableError` |
| `FORMAT_PARSE_FAILED` | Prettier cannot parse generated output | warns and returns original |
| `CLIENT_DEPENDENCY_FORBIDDEN` | generated client imports a runtime/framework | not implemented |
| `DEPENDENCY_UNDECLARED` | generated store import is not a declared peer | not implemented |
| `GENERATED_ARTIFACT_INVALID` | generated module does not parse/compile | covered by tests, no code |
| `CATALOG_DOMAIN_LEAK` | catalog contains product/private domain content | not implemented |
| `POSTGRES_CONNECTION` | live database connection fails | `PostgresConnectionError` |
| `DDL_PARSE_FAILED` | unparseable or empty DDL | not implemented; empty schema |
| `NONDETERMINISTIC_OUTPUT` | byte comparison of two runs fails | not implemented |
| `SURE_UI_CLASS_UNPUBLISHED` | class or block not in installed sure-ui | block check only |
| `SURE_UI_INCOMPATIBLE` | sure-ui version outside the tested range | not implemented |
| `COVERAGE_MISSING` / `DEMO_STALE` | missing or outdated demo | not implemented |
| `TRACEABILITY_MISSING` | artifact has no versioned header | not implemented |
| `SENSITIVE_SINK_UNSAFE` | sensitive type would reach a plaintext sink | not implemented |

### Versioning rules

- SemVer. In 0.x, a minor bump may change generated bytes; a patch must not
  change output except to fix a defect covered by a test.
- Adding a catalog type or component is a minor change. Changing a type's
  `match`, `validation`, `sanitize` or `hints` changes output and is at least a
  minor change. Removing or renaming a type/component is a breaking change.
- A generated artifact header carries `catalogSchema`, `catalogEntry`,
  `catalogHash`, `sureUi`, `version`, `tier`, `locale`, `theme` and `table`.
  Consumers may pin on it.
- `sure-ui` block removals, class removals, `compose()` signature changes and
  `notifications.js` export changes are breaking for this package even if
  `sure-ui` calls them a patch.
- Generated store code may only import `sure-state`; adding any other import is
  a breaking change to the generated contract.

## 5. Invariants

**Conformance at a glance:** 3 tested, 13 specified, 0 hardened. A `tested`
status means a real test exercises the core claim today. It does not mean
`hardened`; that requires the negative and property tests in section 10.

| ID | Statement | Type | Enforcement | Evidence | Status |
|---|---|---|---|---|---|
| `SURE-FACTOR-001` | Same schema, tier, catalog bytes, options and sure-ui version produce byte-identical artifacts in separate processes. | determinism | byte/hash test in CI | none yet | specified |
| `SURE-FACTOR-002` | Unmatched type, missing capability or unparseable DDL fails closed; never falls back to `text` or an empty rule. | safety | negative tests | counter-evidence in `src/match.test.ts` | specified |
| `SURE-FACTOR-003` | One validation plan feeds output, route, client and store; tier, required, regex, lengths, enum and lookup agree. | correctness | parity test | partial, no cross-target compare | specified |
| `SURE-FACTOR-004` | Input sanitation is ordered and idempotent; output escaping is terminal and sink-correct; client and server agree. | security | property + sink tests | partial, parity test misses quote/slash | specified |
| `SURE-FACTOR-005` | Every template i18n key is present and non-empty for the tier locale; locale/key errors are explicit. | compat | completeness test | counter-evidence: component keys absent | specified |
| `SURE-FACTOR-006` | Every emitted class is published sure-ui or allowlisted; every `sure_ui` block exists; no private palette. | compat | class/block coverage | partial: blocks only | specified |
| `SURE-FACTOR-007` | Generated client module has zero runtime imports, zero framework and runs with DOM only. | contract | coverage + compile + browser | `src/coverage.test.ts`, `src/generate-client.test.ts` | tested |
| `SURE-FACTOR-008` | Generated artifact imports (`express`, `zod`, `sure-state`) are declared peers; no invented runtime dependency. | contract | dependency scan | counter-evidence: none declared | specified |
| `SURE-FACTOR-009` | Catalog is generic: no product, customer, private schema, pricing or workflow domain; examples use `example.com`. | safety | deny-list scan + review | counter-evidence: mail/chat/patient entries | specified |
| `SURE-FACTOR-010` | JSON round-trips; YAML round-trips for the catalog schema; XML/Markdown are declared one-way; parsers fail closed. | correctness | property + negative tests | partial; invalid YAML returns `{}` | specified |
| `SURE-FACTOR-011` | Every artifact carries a machine-readable versioned traceability header. | compat | header parse test | partial: names only | specified |
| `SURE-FACTOR-012` | Every component and renderer kind has a real generated demo, browser evidence and a stale-demo check. | correctness | e2e + CI diff | partial: catalog kinds only | specified |
| `SURE-FACTOR-013` | sure-ui range is explicit and tested (0.3.6 floor, 0.3.8 tested, `<0.4.0` declared); Node range is tested. | compat | CI matrix + manifest | counter-evidence: exact 0.3.8 pin | specified |
| `SURE-FACTOR-014` | One table per generation call; unknown or conflicting selection fails; no cross-table flattening. | correctness | unit tests | `src/generate.resources.test.ts` | tested |
| `SURE-FACTOR-015` | Generated JS/TS parses, client code runs in Chromium, HTML has the required structure, stores compile. | correctness | parse/compile/browser | `src/generate.parseability.test.ts`, e2e | tested |
| `SURE-FACTOR-016` | Sensitive types never reach a plaintext sink; `security.encrypt` and `password` are enforced or refused. | security | negative tests | counter-evidence: route returns values | specified |

### Invariant detail

```yaml
id: SURE-FACTOR-001
statement: >
  For a fixed SchemaInfo, tier, component definition (including the exact
  catalog YAML bytes), locale, theme, table selection and installed sure-ui
  version, two invocations in separate Node processes must emit byte-identical
  GeneratedOutput, generateStore, generateClientComponent and
  generateReportModule strings. No filesystem enumeration order, process id,
  clock, random value, environment variable, locale collation, object identity
  or unordered map may affect the bytes.
type: determinism
enforcement:
  - test/determinism.test.ts: two child processes, SHA-256 each artifact, repeat
    with shuffled catalog enumeration; all three hashes equal.
  - src/match.ts: sort catalog file names before loading.
evidence: []
status: specified
failure: NONDETERMINISTIC_OUTPUT
```

`loadAllTypesSync` and `loadAllTypes` currently use `readdirSync` order. That is
not guaranteed by Node, and a tie between catalog types is resolved by array
order (`scored.sort` is stable). A byte-level test would expose it on a
different filesystem. Until the test exists, no deterministic-output claim is
allowed.

```yaml
id: SURE-FACTOR-002
statement: >
  If no catalog type matches a column, or the matched type lacks an explicit
  definition for a capability the selected tier requires, generation must fail
  with TYPE_UNMATCHED or CAPABILITY_UNSUPPORTED naming the table, column and
  capability. It must not substitute text, an empty string, an empty array or a
  skipped field. A null explicitly declared in the catalog is a supported no-op;
  an absent key is not. Empty or unparseable DDL fails with DDL_PARSE_FAILED.
type: safety
enforcement:
  - test/fail-closed.test.ts: unknown type, missing tier block, missing sanitize
    recipe, unparseable DDL and empty DDL each throw; no output is returned.
evidence:
  - src/match.test.ts: "falls back to text for unknown columns" asserts the
    current opposite behaviour.
  - src/introspect.ts: introspectSchemaFromDdl returns { tables: [] }.
status: specified
failure: TYPE_UNMATCHED | CAPABILITY_UNSUPPORTED | DDL_PARSE_FAILED
```

There is a second fallback: `inputTypeForColumn` returns `text` for any SQL type
it does not recognise (`generate.ts`, `generate-client.ts`). That is a control
choice, not a catalog fallback, but it must still be explicit: either map the
type or fail. `OPEN-SURE-FACTOR-002` covers both.

```yaml
id: SURE-FACTOR-003
statement: >
  A single ValidationPlan(column, matchedType, tier) is the only source of
  validation. output.validation, the express/zod route, ClientFieldSpec and the
  store types are projections of it. required, regex source and flags,
  minLength, maxLength, enum and lookup are identical across targets. The route
  uses the requested tier. A malformed regex fails with VALIDATION_INVALID.
type: correctness
enforcement:
  - test/validation-parity.test.ts: for every type and tier, deep-compare the
    normalized constraint sets from server and client.
evidence:
  - src/generate.ts: generateRoutes reads tiers.production ?? tiers.prototype
    regardless of the requested tier.
  - src/generate-client.ts: buildClientFields reads type.validation (top level)
    and validateForm treats a malformed regex as valid.
  - src/generate.ts: generateForTier output.validation reads tiers[tier].
status: specified
failure: VALIDATION_INVALID
```

Consequences today: a `vibe` call can emit vibe rules in `output.validation`,
production rules in `routes`, and top-level rules in the client; `minLength` and
`lookup` are never enforced by the server; a nullable column is still required by
the route schema because `z.string()` has no `.optional()`.

```yaml
id: SURE-FACTOR-004
statement: >
  Input sanitation is ordered and idempotent. For every catalog recipe P and
  Unicode string x, sanitize(sanitize(x,P),P) equals sanitize(x,P). Steps run in
  declared order and are not reordered or deduplicated. sanitizeOutput/htmlEscape
  is a terminal boundary applied exactly once and is not composed with itself.
  Every sink gets the right escaper: HTML text/attribute entities, URL scheme
  allowlist plus attribute escaping, JS/TS string literals via JSON.stringify,
  SQL identifiers via a quoted-identifier helper if SQL is ever emitted. An
  unknown step fails with SANITIZE_STEP_UNKNOWN. The client copy is byte-equal
  to the server implementation for every step.
type: security
enforcement:
  - test/sanitize-properties.test.ts: idempotence over all catalog recipes and a
    Unicode corpus; server/client byte equality.
  - test/sanitize-sinks.test.ts: XSS corpus through HTML, rich text, URL and JS
    literal sinks.
evidence:
  - src/sanitize.test.ts: covers steps; explicitly asserts unknown steps are
    skipped.
  - src/generate-client.test.ts: the parity sample set contains no apostrophe or
    slash, so the divergent htmlEscape implementations pass.
status: specified
failure: SANITIZE_STEP_UNKNOWN | SANITIZE_SINK_UNSAFE
```

Concrete divergences to fix: the client maps `'` to `&#x2F;` and never maps `/`;
the server maps `'` to `&#39;` and `/` to `&#x2F;`. The client
`stripDirectionOverrides` omits U+061C, U+200E, U+200F and U+206A–U+206F. The
generated route interpolates `tableName` into a single-quoted JS string without
escaping it. `htmlEscape` is not idempotent by design, so it must not be part of
an input recipe; it is the terminal output step.

```yaml
id: SURE-FACTOR-005
statement: >
  For the selected locale and tier, every key the template references exists in
  output.i18n with a non-empty value, except help and error.format which may be
  explicitly empty and then must not render an empty element. Type keys and
  component keys (submitLabel, cancelLabel, emptyLabel) are included. label is a
  human-readable localized string, not the type name. Unsupported locale fails
  with I18N_LOCALE_UNSUPPORTED; missing key fails with I18N_KEY_MISSING. Floors:
  vibe=en, prototype=en+es, production=en+es+fr.
type: compat
enforcement:
  - test/i18n-completeness.test.ts: parse every template expression, resolve it
    against output.i18n, fail on unresolved keys or empty required values.
evidence:
  - src/generate.test.ts: asserts Object.keys(result.i18n).length >= 0.
  - src/generate.ts: generateI18n emits type keys only; label = type.name;
    unknown locale returns {}.
status: specified
failure: I18N_LOCALE_UNSUPPORTED | I18N_KEY_MISSING
```

The form template references `components.<name>.submitLabel`; the table template
references `components.<name>.emptyLabel`. Neither is emitted by `generateI18n`,
so the generated page has an unresolved key even though the catalog component
declares `submitLabel` for en/es/fr. `data-table` and `crud-resource` declare no
`emptyLabel` at all.

```yaml
id: SURE-FACTOR-009
statement: >
  The catalog contains only generic, domain-neutral types and components. It
  contains no product, customer, private schema, pricing or workflow-specific
  entity such as mail, chat, patients, insurance claims or medication. Examples
  use example.com and fictional generic entities. Sensitive-standard types may
  exist only as generic definitions with synthetic examples. Vendor or personal
  URLs are forbidden.
type: safety
enforcement:
  - test/catalog-generic.test.ts: deny-list scan of catalog YAML and README
    examples; allowlist generic standards by type name.
  - review: every new entry needs a domain-neutral justification.
evidence:
  - catalog/components/mail-search-filter.yaml
  - catalog/components/session-list.yaml
  - catalog/components/message-actions.yaml
  - catalog/components/account-settings.yaml
  - catalog/components/page-footer.yaml (real vendor URL)
  - catalog/components/form.yaml (patient intake example)
status: specified
failure: CATALOG_DOMAIN_LEAK
```

This is a blocking gap, not a style issue. `mail-search-filter` duplicates the
generic `search-filter`; `session-list` and `message-actions` are chat product
chrome; `account-settings` is an IMAP/SMTP product form. They should move to the
consumer that owns that domain, leaving generic `search-filter`, `data-table`,
`form`, `dialog`, `settings`, `footer`, `menu`, `markdown`, `auth-*` and
`crud-resource` (with generic examples).

```yaml
id: SURE-FACTOR-010
statement: >
  JSON round-trips exactly. YAML round-trips (parseYaml(toYaml(x)) deep-equals
  x) for the closed catalog schema and quotes any scalar that would reparse
  differently. XML and Markdown are explicitly one-way exports. HTML/CSS/JS are
  generated artifacts, not serialization formats. Parsers fail closed with
  SERIALIZE_PARSE_FAILED; cycles fail with SERIALIZE_CYCLE; unknown formats fail
  with SERIALIZE_FORMAT_UNSUPPORTED.
type: correctness
enforcement:
  - test/serialize-properties.test.ts: JSON exactness, YAML catalog round-trip,
    explicit one-way assertions for XML/Markdown, negative tests for invalid
    input, cycles and unknown formats.
evidence:
  - src/serialize.test.ts: one simple YAML round-trip with whitespace
    normalization; invalid YAML becomes {}.
  - src/serialize.ts: fromXml is best-effort; toMarkdown has no parser; no cycle
    detection.
status: specified
failure: SERIALIZE_PARSE_FAILED | SERIALIZE_CYCLE | SERIALIZE_FORMAT_UNSUPPORTED
```

One-way must be documented, not implied. `fromXml(toXml(x))` loses type fidelity
(`"42"` becomes `42`, `"true"` becomes `true`), attributes are not represented,
and repeated tags are the only array encoding. Markdown has no inverse. That is
acceptable only if the API and README say so.

```yaml
id: SURE-FACTOR-011
statement: >
  Every generated artifact starts with a machine-readable @sure-factor JSON
  header containing generator, version, catalogSchema, catalogEntry, catalogHash,
  tier, sureUi, locale, theme, table and every byte-affecting option. The header
  is stable for identical inputs and parseable without executing the artifact.
type: compat
enforcement:
  - test/traceability.test.ts: for every generator and component, parse the first
    line/comment as JSON and compare to installed versions and input options.
evidence:
  - src/generate.ts: routes name the table; styles name the theme and blocks;
    client modules name catalog/<name>.yaml; no versions, tier, locale or hash.
  - src/generate-store.ts: fullCode has no header.
status: specified
failure: TRACEABILITY_MISSING
```

Header forms: `// @sure-factor {"version":"0.6.2",...}` for JS/TS and
`<!-- @sure-factor {...} -->` for HTML/CSS. The header must be the first bytes of
the artifact, not a comment after generated imports.

```yaml
id: SURE-FACTOR-013
statement: >
  sure-ui tested version is 0.3.8; minimum is 0.3.6; declared range is
  >=0.3.6 <0.4.0 until a matrix proves otherwise. package.json declares the
  range, not an exact pin. CI runs registry, class and compose tests against at
  least 0.3.6 and 0.3.8. Node is >=20; CI covers Node 20 and the current LTS.
  Any block/class/notifications failure inside the range blocks release.
type: compat
enforcement:
  - CI matrix over sure-ui 0.3.6/0.3.8 and Node 20/LTS.
  - package.json range.
  - src/registry.test.ts block, class and notifications checks.
evidence:
  - package.json: "@shing.wong/sure-ui": "0.3.8" (exact).
  - CHANGELOG.md: says ^0.3.6, but the manifest does not.
  - src/registry.test.ts: asserts document and figure exist in COMPONENTS.
status: specified
failure: SURE_UI_INCOMPATIBLE
```

```yaml
id: SURE-FACTOR-016
statement: >
  Any type with security.encrypt true, or name password, is not emitted into a
  plaintext sink by default. generateForTier emits an explicit hashing or
  encryption hook and omits the raw value from responses, or fails with
  SENSITIVE_SINK_UNSAFE. security.encrypt is machine-checked against the
  generated route and store. Generated logs contain no field values.
type: security
enforcement:
  - test/sensitive-types.test.ts: password, ssn, ein and credit-card columns;
    assert the route does not return the raw value and logs contain no value.
evidence:
  - catalog/types/password.yaml: says hash server-side/bcrypt; no hash generated.
  - catalog/types/ssn.yaml: declares encrypt at rest; generation ignores it.
  - src/generate.ts: route response includes every sanitized field.
status: specified
failure: SENSITIVE_SINK_UNSAFE
```

## 6. Bounds and concurrency

These are target bounds. They are not measured yet (`OPEN-SURE-FACTOR-015`).
They exist so "bounded" is a number, not an adverb.

| Dimension | Bound | Measurement |
|---|---|---|
| Columns per generation call | 2,000 | p95 ≤ 2 s on the CI runner |
| Generated fields per artifact | 2,000 | p95 ≤ 2 s on the CI runner |
| Generated artifact size | 16 MiB each | byte count at emit |
| Generation side effects | synchronous, no network, no file writes | code review + test |
| Sanitize input | 1 MiB per call | p95 ≤ 50 ms per step |
| Sanitize steps | 32 per pipeline | catalog lint |
| Serialization depth | 64 | property test |
| Serialization output | 16 MiB per call | byte count |
| DDL input | 1 MiB, 1,000 tables | p95 ≤ 1 s |
| i18n keys | 5 per matched type plus 3 per component | template scan |

Concurrency model: generation is synchronous and reentrant. There is no worker
or thread model. Module-level caches (`notificationsSource`, `prettierPromise`)
are memoized immutable values and must not change bytes between calls. Catalog
enumeration must be sorted by file name; schema columns keep ordinal order; i18n
and validation maps are emitted in a defined order (table, ordinal, column) so
byte identity is not an accident of insertion order. No generated artifact may
embed a timestamp, pid, hostname or random id.

## 7. Failure and degradation

| Condition | Required behaviour | Current behaviour |
|---|---|---|
| `sure-ui` absent or unreadable | module load/generation fails with `SURE_UI_INCOMPATIBLE`; no vendored fallback | import fails; `generateStyles` throws |
| `notifications.js` absent | `SURE_UI_INCOMPATIBLE` | throws a prose error |
| sure-ui block not in `COMPONENTS` | registry test fails; generation fails with `SURE_UI_CLASS_UNPUBLISHED` | registry test fails; generation may call `compose` first |
| `prettier` absent | `PRETTIER_UNAVAILABLE`; never claim formatted output | `PrettierUnavailableError` |
| Prettier cannot parse generated snippet | return original and warn; a hardened path fails with `FORMAT_PARSE_FAILED` | warns and returns original |
| PostgreSQL absent/unreachable | `POSTGRES_CONNECTION`; DDL path still works | `PostgresConnectionError` |
| DDL empty/unparseable | `DDL_PARSE_FAILED` | returns `{ tables: [] }` |
| YAML/JSON/XML invalid | `SERIALIZE_PARSE_FAILED` | JSON/XML throw; YAML returns `{}` |
| Unknown component/table/theme/format | named error; no output | prose errors (theme from `compose`) |
| No catalog type matches | `TYPE_UNMATCHED` | substitutes `text` with confidence 0 |
| Matched type lacks tier capability | `CAPABILITY_UNSUPPORTED` | skips the field or emits nothing |
| Missing i18n key/locale | `I18N_KEY_MISSING`/`I18N_LOCALE_UNSUPPORTED` | empty map, empty label, type name |
| Unknown sanitize step | `SANITIZE_STEP_UNKNOWN` | warns and continues |
| Sensitive type without a safe sink | `SENSITIVE_SINK_UNSAFE` | raw value returned |
| Over quota/slow DB | `pg` timeout surfaces through `POSTGRES_CONNECTION` | same |
| Malformed generator input (e.g. a column name with `'`) | escaped per sink; never break out of a JS string | `generateRoutes` interpolates `tableName` raw |
| Caller-supplied `renderMenu` icon | parse as XML and apply the explicit SVG namespace/tag/attribute allowlist; never use an HTML sink | explicit allowlist strips unsafe elements and attributes |

No fallback that violates an invariant is allowed. A warning is not a failure
mode for a security or correctness property.

## 8. Security, privacy, data classes, licensing

**Data classes handled by the catalog.** Contact data (email, phone, address),
identity data (full name, SSN, EIN), financial data (credit card), health data
(ICD-10), credentials (password), and generic text/date/URL/JSON. Generated
examples and tests use synthetic values (`user@example.com`, fictional
entities). No real PII or secrets are committed.

**Trust boundaries.**

- Catalog YAML is trusted, reviewed code/data. It is the source of i18n strings,
  regexes and class names. A malicious catalog is out of scope; a malformed one
  is not, and must fail closed.
- DDL and column comments are untrusted input. They are parsed, never executed.
  Column names reach HTML through `htmlAttr`, JSON through `JSON.stringify`, and
  the client through `textContent`. `tableName` currently reaches a generated JS
  string literal unescaped in `generateRoutes`; fix it (SF-004).
- `renderMenu` parses a caller-supplied `icon` as XML and applies an explicit
  SVG namespace/tag/attribute allowlist before importing the node, with no
  HTML sink. It preserves safe geometry elements and strips active or
  unexpected elements, `id`, `style`, `href`, `xlink:href`, `on*` and
  dangerous values.
- Rich text output uses a tag/attribute allowlist; `script`, `style`, `img`,
  `form` and every `on*` handler are dropped. URL schemes `javascript:`,
  `data:` and `vbscript:` are dropped. Footer/markdown links use a scheme
  allowlist and `rel="noopener noreferrer"` for external targets.
- SQL injection: live introspection uses parameterised `ANY($1::text[])`; no
  generated SQL exists today. If a generator emits SQL, identifiers must go
  through a quoted-identifier helper.

**Sensitive types.** `security.encrypt` and the `password` contract are
declarative only; no hashing or encryption is generated, and the route returns
sanitized values. This is a real security gap (SF-016), not a documentation
gap. A consumer must not ship generated password/SSN/card routes as-is.

**Telemetry and retention.** `sure-factor` has no telemetry, no analytics and no
storage. `introspectSchema` reads the database the caller names; generated apps
own retention. `generateStore` emits `console.debug` with the event kind, not
field values; the invariant forbids adding values.

**Licensing.** This package is MIT. Runtime dependencies reviewed: `sure-ui`
0.3.8 (MIT), `pg` 8.23.0 (MIT), `prettier` 3.9.6 (MIT). `sure-state` is not a
dependency of this package and is consumed only by generated store code;
consumers must review its license separately. No third-party notices are
currently generated; if vendored assets are added, they need a notice.

## 9. Compatibility and migration

### sure-ui range

| Fact | Value | Source |
|---|---|---|
| Installed and tested | `0.3.8` | `node_modules`, `package-lock.json` |
| Minimum | `0.3.6` | `document` and `figure` blocks ship from 0.3.6; registry test asserts them |
| Declared supported | `>=0.3.6 <0.4.0` | target; no matrix yet |
| Manifest today | `0.3.8` exact | `package.json` |
| Changelog claim | `^0.3.6` | `CHANGELOG.md` |

The exact pin means a consumer cannot dedupe to a different patch, and the
changelog and manifest disagree. `OPEN-SURE-FACTOR-012` replaces the pin with the
range and adds a CI matrix. Until then the only honest claim is "tested on
0.3.8; 0.3.6 is the documented floor."

### Node range

Declared `>=20`; CI tests Node 20 only. Add the current LTS to the matrix. The
package uses ES2022 and `nodenext` resolution, so the floor is real, not
cosmetic.

### Consumer assumptions

- `generateForTier` output is an express + zod + Handlebars/htmx server module.
  The consumer must provide `express`, `zod`, `@shing.wong/sure-factor/sanitize`,
  a Handlebars renderer and htmx. None of those is declared as a peer today
  (SF-008).
- `generateClientComponent` output is a DOM-only ES module. The consumer must
  provide the mount element and callbacks; no framework and no package is
  required.
- `generateStore` output imports `createEntityStore` from `sure-state`. The
  consumer must install a compatible `sure-state` and its own API routes.
- `generateForTier` styles assume a compatible `sure-ui` and one of its themes.
  The consumer must load the emitted CSS; no theme CSS is vendored.
- `formatGeneratedOutput` assumes `prettier` is installed; without it the call
  fails with `PRETTIER_UNAVAILABLE`.
- `introspectSchema` assumes `pg` or an injected `query` client; the DDL path
  has no database dependency.
- Consumers must treat generated artifacts as build output, not hand-edited
  source. Regenerate after upgrading sure-factor or sure-ui.

### Breaking-change rule

- `sure-ui`: a removed/renamed block, a removed class used by the catalog, a
  changed `compose()` signature, or a changed `notifications.js` export is
  breaking. Bump this package's minor (0.x), narrow the range and update the
  registry test.
- `sure-factor`: removing a public export, removing a `GeneratedOutput` field,
  changing the catalog schema in a non-additive way, or changing generated bytes
  without a patch-level defect is breaking. Add a changelog entry and a
  migration note.
- Catalog schema: the document-part extension is `0.6`. Adding a key is
  additive; removing one is breaking. The generated header carries the schema
  version.
- Rollback: generated artifacts are not stored here; consumers can regenerate
  with a pinned sure-factor and sure-ui version. The traceability header is what
  makes that safe.

## 10. Test plan

| Layer | Required tests | Current |
|---|---|---|
| Unit | existing 394 tests across 21 files | passing (`npm run test:unit`) |
| Determinism | cross-process SHA-256 equality, shuffled catalog enumeration | missing |
| Fail-closed | unknown type, missing capability, empty/invalid DDL, invalid YAML/XML, unknown step | missing (some opposite assertions exist) |
| Validation parity | server route vs `output.validation` vs client spec vs store, every type/tier | missing |
| Sanitization properties | idempotence over catalog recipes and Unicode corpus; sink XSS corpus; server/client equality | partial |
| i18n | template key resolution for every component/tier/locale | missing |
| Class coverage | every emitted class resolved to sure-ui or allowlist; block membership | partial (blocks only) |
| Serialization | JSON exact, YAML catalog round-trip, one-way declarations, invalid input/cycles | partial |
| Traceability | header parse and version/options equality for every artifact | missing |
| Integration | generate → format → parse/compile; store compile with sure-state | partial |
| Browser | one demo per catalog component, no pageerror, root + a11y; document-part demo | partial (catalog kinds only) |
| Performance | 2,000 columns/2 s, 1 MiB sanitize/50 ms per step, DDL 1 MiB/1 s | missing |
| Adversarial | bidi/zero-width/controls, HTML/URL/JS injection, regex DoS, huge inputs | partial |
| CI | `npm run verify`, `build:demos` + clean diff, sure-ui 0.3.6/0.3.8 matrix, Node 20/LTS | current `verify` only |

**Required for `hardened`:** every row above green in CI; negative tests for
SF-001, SF-002, SF-003, SF-004, SF-005, SF-009, SF-010, SF-011, SF-012, SF-013
and SF-016; two independent determinism runs with identical hashes; the sure-ui
matrix; no skipped browser; and every `hardened` invariant linked to a passing
test target. None of that exists today, so this spec does not use `hardened`.

## 11. OPEN items

| ID | Question | Owner | Due |
|---|---|---|---|
| `OPEN-SURE-FACTOR-001` | Add cross-process byte determinism test; sort catalog enumeration. No determinism claim until then. | sure-factor owner | 2026-12-15 |
| `OPEN-SURE-FACTOR-002` | Decide fail-closed contract for unmatched columns and missing tier capabilities; removing `text` fallback is breaking. | sure-factor owner | 2026-12-15 |
| `OPEN-SURE-FACTOR-003` | Unify validation into one `ValidationPlan`; fix route tier, `minLength`, `enum`, `lookup`, required parity, malformed regex. | sure-factor owner | 2026-12-15 |
| `OPEN-SURE-FACTOR-004` | Fix sanitization parity (quote/slash, direction overrides), unknown-step policy, and escape `tableName` in route literals. | sure-factor owner | 2026-12-15 |
| `OPEN-SURE-FACTOR-005` | Emit component i18n keys, localize labels, fail on unsupported locale/missing key. | sure-factor owner | 2026-12-15 |
| `OPEN-SURE-FACTOR-006` | Remove private `preview-panel*`/`mail-search-filter__chips` classes or allowlist them; decide on harmless unpublished classes. | sure-factor owner | 2027-01-15 |
| `OPEN-SURE-FACTOR-007` | Declare `express`, `zod` and `sure-state` as optional peers or document them in the header; fix the "no peer dependencies" README claim. | sure-factor owner | 2026-12-15 |
| `OPEN-SURE-FACTOR-008` | Remove/relocate mail/chat/account product entries and rewrite patient/insurance/medication examples; replace vendor URL with `example.com`. | sure-factor owner | 2027-01-15 |
| `OPEN-SURE-FACTOR-009` | Make invalid YAML/XML fail closed, add cycle detection, declare XML/Markdown one-way, replace the `{}` test. | sure-factor owner | 2026-12-15 |
| `OPEN-SURE-FACTOR-010` | Define and emit the `@sure-factor` header with versions, options and catalog hash. | sure-factor owner | 2027-01-15 |
| `OPEN-SURE-FACTOR-011` | Add document-part demos and a CI regenerate-and-diff step. | sure-factor owner | 2027-01-15 |
| `OPEN-SURE-FACTOR-012` | Replace exact sure-ui pin with the range; add 0.3.6/0.3.8 and Node LTS matrix. | sure-factor owner | 2026-12-15 |
| `OPEN-SURE-FACTOR-013` | Implement or refuse sensitive-type encryption/hashing; stop returning password/SSN/EIN/card values. | sure-factor owner | 2026-12-15 |
| `OPEN-SURE-FACTOR-014` | Introduce stable error codes for every failure path. | sure-factor owner | 2027-01-15 |
| `OPEN-SURE-FACTOR-015` | Benchmark and enforce the section 6 bounds. | sure-factor owner | 2027-01-15 |
| `OPEN-SURE-FACTOR-016` | Resolved in 0.8.3: `renderMenu` parses caller-supplied icons as XML through an explicit SVG namespace/tag/attribute allowlist with no `innerHTML` sink. | sure-factor owner | 2026-12-17 |

## 12. Change log

| Date | Change | Version |
|---|---|---|
| 2026-11-30 | Initial invariant spec: 16 invariants, 16 open items, sure-ui range recorded, conformance gaps identified. | 0.6.2 |
| 2026-12-15 | Add five accounting catalog types (`money-minor`, `iso-currency`, `account-code`, `fiscal-period`, `journal-ref`), accept `componentDefinition` on the client target, render contributed `tree-table`/`split-line-editor`/`approval-banner`, and remove the generated menu HTML sink. | 0.8.0 |
| 2026-12-15 | Fix `split-line-editor` exact decimal parsing (`BigInt` minor units, fail-closed malformed/over-precision input, ISO 4217/SCU scale) and auth-screen table misclassification; release 0.8.1. | 0.8.1 |
| 2026-12-17 | Harden generated menu inline SVG icons with an explicit namespace/tag/attribute allowlist and escaped scheme regex; add opt-in exact rational fraction support to `split-line-editor`; release 0.8.3. | 0.8.3 |
| 2026-12-18 | Add additive client-target `renderForm` layout/hideTitle options, `FieldSpec` span/inputMode, and numeric `ColumnSpec` alignment; widen sure-ui range to `<0.7.0`; release 0.8.4. | 0.8.4 |
| 2026-12-18 | Add explicit-selection `host-address` catalog type with deterministic IPv4/IPv6/hostname validation, client/server parity, override/help precedence, UI metadata and localized code messages; release 0.9.0. | 0.9.0 |
