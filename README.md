<!-- SPDX-License-Identifier: MIT -->
# sure-factor

**Database schema → production-grade UI components.** A code generation framework that introspects SQL schemas, matches columns to a typed catalog, and generates validated, sanitized, internationalized form UIs at three tiers — vibe, prototype, and production.

```ts
import { introspectSchemaFromDdl } from '@shing.wong/sure-factor/introspect'
import { matchColumnToTypeSync, loadAllTypesSync } from '@shing.wong/sure-factor'
import { generateForTier } from '@shing.wong/sure-factor/generate'

const schema = introspectSchemaFromDdl(`CREATE TABLE patients (
  id UUID PRIMARY KEY,
  email VARCHAR(255) NOT NULL,
  full_name VARCHAR(100),
  zip VARCHAR(5)
);`)

const output = generateForTier(schema, { tier: 'production', component: 'form' })
// → { routes, template, i18n, styles, validation, sanitization, ... }
```

### Why sure-factor?

| Problem | How sure-factor solves it |
|---------|--------------------------|
| **Forms are repetitive** | SQL schema → full form UI in one step. Introspect, match, generate — no hand-written forms. |
| **Validation is scattered** | Type definitions encode regex, length, and lookup validation per tier. Same validation for vibe (quick) and production (strict). |
| **Sanitization is an afterthought** | Declarative pipeline per type: `[trim, lowercase, normalize(NFKC), slice(0, 254)]`. Input and output pipelines are separate. |
| **i18n is tedious** | Type hints include English, Spanish, and French placeholders, help text, and error messages. Generated forms are multi-language from day one. |
| **Code quality varies by stage** | Three tiers: vibe (quick regex), prototype (full validation + 2-3 languages), production (lookup datasets + encryption + audit). |
| **No standard type catalog** | 22 built-in types (email, zip5, icd10, money-minor, account-code, host-address, ...) with match rules, validation, sanitization, i18n, and security policies. |

### How it compares

| | sure-factor | QuickDBD / dbdiagram | Prisma | Low-Code platforms |
|---|---|---|---|---|
| SQL schema → UI | ✅ Full pipeline | ❌ Diagram only | ⚠️ Schema only | ❌ Proprietary DSL |
| Type catalog | ✅ 22 types, YAML-defined | ❌ | ⚠️ Native types only | ❌ |
| Tiered generation | ✅ vibe / prototype / production | ❌ | ❌ | ❌ |
| i18n built-in | ✅ en/es/fr per type | ❌ | ❌ | ❌ |
| Sanitization pipeline | ✅ Declarative input + output steps | ❌ | ❌ | ❌ |
| Lookup datasets | ✅ ICD-10, ZIP codes | ❌ | ❌ | ❌ |
| Audio feedback | ✅ Error bell, success chime, voice help | ❌ | ❌ | ❌ |
| Export formats | ✅ HTML + CSS + JS + YAML + JSON + XML | ❌ | ❌ | ❌ |
| Framework | Agnostic (generates HTML/CSS/JS) | ❌ | ❌ | ❌ |
| File size | ~1 MB (catalog + engine) | N/A | ~15 MB | N/A |

## Architecture

```
                    ┌──────────┐
   DDL or SQL ─────▶│introspect│
                    │DDL→Schema│
                    └────┬─────┘
                         │ SchemaInfo
                         ▼
                    ┌──────────┐    ┌─────────────┐
                    │  match   │◀───│catalog/types │
                    │ col→type │    │22 YAML defs  │
                    └────┬─────┘    └─────────────┘
                         │ TypeMatchResult
                         ▼
                    ┌──────────┐    ┌────────────────┐
                    │ generate │◀───│catalog/components│
                    │ tiered   │    │5 templates      │
                    │ output   │    └────────────────┘
                    └────┬─────┘
                         │ routes, template, i18n, styles,
                         │ validation, sanitization, scripts
                         ▼
                    ┌──────────┐
                    │  format  │
                    │(Prettier)│
                    └──────────┘
```

**Three phases:**

1. **Introspect** — Parse DDL or query `information_schema` → `SchemaInfo` (tables, columns, types, constraints, foreign keys)
2. **Match** — Match each column to catalog type definitions using name patterns + data type rules → `TypeMatchResult` with confidence scoring
3. **Generate** — Produce tier-aware output: routes, templates, i18n, sanitization pipeline, validation rules, theme CSS, and sure-state stores

## Installation

```bash
npm install @shing.wong/sure-factor
```

No peer dependencies. `pg` and `prettier` are regular dependencies, so live
schema introspection and code formatting work without extra setup.

Requires Node >= 20.

## Quick Start

```ts
import { introspectSchemaFromDdl } from '@shing.wong/sure-factor/introspect'
import { loadAllTypesSync, matchColumnToTypeSync } from '@shing.wong/sure-factor'
import { generateForTier } from '@shing.wong/sure-factor/generate'
import { generateStore } from '@shing.wong/sure-factor/generate-store'
import { sanitize } from '@shing.wong/sure-factor/sanitize'
import { convert } from '@shing.wong/sure-factor/serialize'

// 1. Introspect — parse DDL into typed schema
const schema = introspectSchemaFromDdl(`
  CREATE TABLE patients (
    id UUID PRIMARY KEY,
    email VARCHAR(255) NOT NULL,
    full_name VARCHAR(100) NOT NULL,
    diagnosis VARCHAR(8),
    zip VARCHAR(5)
  );
`)

// …or introspect a live database (the `pg` driver ships as a dependency):
// import { introspectSchema } from '@shing.wong/sure-factor'
// const live = await introspectSchema(process.env.DATABASE_URL!, ['public'])

// 2. Match — match columns to catalog types
const allTypes = loadAllTypesSync()
const emailCol = schema.tables[0]!.columns.find(c => c.columnName === 'email')!
const result = matchColumnToTypeSync(emailCol, allTypes)
// → { type: { name: 'email', confidence: 1 }, confidence: 1 }

// 3. Generate — produce tiered UI output
const output = generateForTier(schema, { tier: 'production', component: 'form' })
// → {
//     routes: "app.post('/patients', ...)",
//     template: "<form class='sure-form'>...",
//     i18n: { email_placeholder: 'user@example.com', ... },
//     styles: "@layer sure.tokens, ... sure-ui compose [form, buttons]...",
//     notifications: "…showNotification() runtime… | null (inline-only)",
//     validation: "z.string().regex(/^[a-zA-Z0-9.../).max(254)",
//     sanitization: "[trim, lowercase, normalize(NFKC), ...]"
//   }

// 4. Generate a sure-state store
const store = generateStore({
  tableName: 'patients',
  columns: schema.tables[0]!.columns,
  tier: 'production',
})
// → { interfaceCode, apiCode, storeCode, fullCode }

// 5. Sanitize input
sanitize('  user@Example.COM  ', ['trim', 'lowercase', 'normalize(NFKC)'])
// → 'user@example.com'

// 6. Serialize between formats
convert(yamlString, 'yaml', 'json')   // YAML → JSON
convert(jsonString, 'json', 'md')     // JSON → Markdown
```

## Type Catalog

22 built-in type definitions in `catalog/types/`:

| Type | Match patterns | Validation | Sanitization | Security |
|------|---------------|------------|--------------|----------|
| `email` | `%email%`, `%mail%` | RFC 5322 regex | trim, lowercase, normalize(NFKC) | Unicode normalization |
| `zip5` | `%zip%`, `%postal%` | `^\d{5}$` | stripNonDigits, slice(5) | — |
| `zip9` | `%zip9%`, `%zip+4%` | `^\d{5}-\d{4}$` | format to 5+4 | — |
| `ssn` | `%ssn%`, `%social%` | `^\d{3}-\d{2}-\d{4}$` | stripNonDigits, format | Encrypt at rest |
| `ein` | `%ein%` | `^\d{2}-\d{7}$` | stripNonDigits, format | Encrypt at rest |
| `full-name` | `%name%`, `%full_name%` | 2-100 chars | collapseWhitespace, title case | — |
| `icd10` | `%diagnosis%`, `%icd%`, `%code%` | `^[A-Z]\d{2}\.\d{1,2}$` | uppercase | Lookup dataset |
| `intl-phone` | `%phone%` | E.164 | stripNonDigits | — |
| `us-phone` | `%phone%` with US hint | `^\d{10}$` | format (XXX) XXX-XXXX | — |
| `us-address` | `%address%`, `%street%` | Multi-line | collapseWhitespace | — |
| `host-address` | explicit selection only (no `match.sql`) | IPv4 / IPv6 / hostname syntax | trim | Syntactic only; no DNS/network I/O |
| `date-iso` | `%date%`, `%created%` | ISO 8601 | trim | — |
| `date-us` | `%date%` with US hint | MM/DD/YYYY | format | — |
| `password` | `%password%`, `%pwd%` | 8+ chars, complexity | N/A (hash server-side) | Bcrypt |
| `credit-card` | `%card%`, `%cc%` | Luhn check | stripNonDigits | Encrypt at rest |
| `url` | `%url%`, `%website%` | URL regex | trim, lowercase | — |
| `money-minor` | integer `%amount%`, `%debit%`, `%credit%`, `%balance%`, `%_minor%` | Signed 1-19 digit integer | trim, stripControl, normalize(NFKC), slice | Exact integer minor units, never float |
| `iso-currency` | `%currency%`, `%ccy%` | `^[A-Z]{3}$` | trim, uppercase, stripControl, slice(3) | Host validates supported currencies |
| `account-code` | `%account_code%`, `%acct_code%`, `%gl_account%`, `%ledger_account%` | `^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$` | trim, uppercase, stripControl, slice(32) | Host owns COA hierarchy rules |
| `fiscal-period` | `%fiscal_period%`, `%period_code%`, `%period_key%`, `%fiscal_year%`, `%period%` | `YYYY`, `YYYY-Q1..Q4`, `YYYY-01..12` or `FY+YYYY` | trim, uppercase, stripControl, slice(7) | Period dates/close state live in host schema |
| `journal-ref` | `%journal_ref%`, `%journal_entry%`, `%journal_no%`, `%entry_ref%`, `%voucher_no%` | `^[A-Za-z0-9][A-Za-z0-9._/-]{0,31}$` | trim, uppercase, stripControl, slice(32) | Uniqueness is a tenant/company constraint |

### Example type definition

```yaml
# catalog/types/email.yaml
name: email
description: Email address conforming to RFC 5322
match:
  sql: column_name LIKE '%email%' OR column_name LIKE '%mail%'
  regex: ^[^@]+@[^@]+\.[^@]+$
  maxLength: 254
validation:
  regex: ^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$
  maxLength: 254
sanitize:
  input: [trim, lowercase, normalize(NFKC), slice(0, 254)]
  output: [htmlEscape]
hints:
  en: { placeholder: 'user@example.com', help: 'Email address' }
  es: { placeholder: 'usuario@example.com', help: 'Dirección de correo' }
  fr: { placeholder: 'utilisateur@example.com', help: 'Adresse e-mail' }
tiers:
  vibe:
    validation: { regex: ^[^@]+@[^@]+\.[^@]+$ }
    sanitize: [trim, lowercase]
  prototype:
    validation: { regex: [full RFC], maxLength: 254 }
    sanitize: [trim, lowercase, normalize(NFKC), slice(254)]
    hints: { en, es }
  production:
    validation: { regex: [full RFC], maxLength: 254, lookup: null }
    sanitize: [trim, lowercase, normalize(NFKC), slice(254)]
    hints: { en, es, fr }
security:
  encrypt: false
  notes:
    - 'Normalize Unicode NFKC to prevent homoglyph attacks'
    - 'Lowercase to ensure case-insensitive matching'
```

## Component Catalog

5 component templates in `catalog/components/`:

| Component | Description | Notification Modes | CSS Classes |
|-----------|-------------|-------------------|-------------|
| `form` | Single-column create/edit form | inline, toast, statusBar, sidePanel | `.sure-form__*` |
| `form-modal` | Modal dialog form | inline, toast, statusBar | `.sure-modal__*` |
| `data-table` | Read-only data table | toast | `.sure-table__*` |
| `crud-resource` | Full CRUD with table + modal | inline, toast, statusBar, sidePanel | `.sure-crud__*` |
| `search-filter` | Search with filter controls | inline, toast | `.sure-search__*` |

### Contributed generic components (`componentDefinition`)

Shared entries live in `sure-store/components/` and are passed through
`componentDefinition` on both `generateForTier` and `generateClientComponent`:

- `tree-table` — hierarchical ledger rows (`sure-tree-table__*`, `.sure-num`).
- `split-line-editor` — balanced multi-line debit/credit grid with a
  submit-disabled-until-balanced gate. Amounts are parsed as exact decimal
  strings into `BigInt` minor units (no floating point); `currency` selects
  ISO 4217 decimals (`decimals` and the GnuCash commodity `scu` factor
  override), and malformed or over-precision input fails closed instead of
  rounding. Pass `allowRationals: true` to `splitTotals` or
  `renderSplitLineEditor` to sum exact `"num/denom"` fractions (for example
  thirds) as reduced `BigInt` rationals and round only the displayed totals;
  the default stays decimal-only and rejects `/`.
- `approval-banner` — approval decision banner with approve/reject actions.

Their generated markup is built with the DOM element factory in the client
target (no HTML sinks); the server target composes the declared sure-ui blocks,
including the opt-in `num` and `tree-table` families when sure-ui 0.5.0 is
installed.

### One resource per generation

`generateForTier` generates **one table per call**. For a multi-table schema,
pass `tableName` (or its `resource` alias) and call it once per table:

```ts
for (const table of schema.tables) {
  const output = generateForTier(schema, {
    tier: 'production', component: 'form', tableName: table.tableName,
  })
}
```

Fields, routes, i18n, validation and sanitisation are all scoped to that table;
unrelated tables are never flattened into one form. When the option is omitted
the first table in the schema is used — the table the routes already targeted —
so single-table callers are unchanged. An unknown table name fails loudly.

Template shape follows the catalog entry: form components keep the htmx/express
`<form>` with `hx-post`, `data-table` emits a real `<table>` (`thead`/`tbody`,
`.sure-table__*` cells bound to `{{#each rows}}`), and document parts emit their
own markup. Class names always come from the entry's `cssClasses`.

### Menu shortcuts

`horizontal-icon-menu` is application chrome, so its items come from the caller.
An item may carry a display-only `shortcut`, such as `Ctrl+Shift+C`. The
generated menu puts the same name on both `title` and `aria-label`, using the
fixed form **`"<Description> (<Shortcut>)"`**:

```ts
const nav = renderMenu({
  items: [{ id: 'copy', label: 'Copy', title: 'Copy Output', shortcut: 'Ctrl+Shift+C', onClick }],
})
// tooltip and accessible name: "Copy Output (Ctrl+Shift+C)"
```

`shortcut` is shown, never parsed: it binds no key. The name is rebuilt live
with `setMenuShortcut(root, id, shortcut)` (pass `null` to clear); a badge
change through `setMenuBadge(root, id, count)` keeps the shortcut, and the
combined form is `"<Description> (<Shortcut>) (<N> new)"`.

### Document parts (report entries)

A catalog entry may describe a **document part** instead of a form. Five optional
keys extend `CatalogComponent` for this; they are data, not a second registry
(the entries themselves live in `sure-store/components/`):

| Key | Shape | Purpose |
|-----|-------|---------|
| `family` | `structure \| data \| figure` | which part of a document this is |
| `data` | `{ entity?, projection?, shape? }` | store name, the closed set of column names, and shape (`record \| rows \| series \| none \| derived`) |
| `print` | `{ keepTogether?, breakBefore?, repeatHeader?, … }` | the three checked booleans; other print declarations pass through to sure-document |
| `guards` | `string[]` | expressions to verify at render time |
| `fixture` | `{ input?, expect? }` | seeded, synthetic input and the facts its output must hold |

```ts
import {
  isDocumentPart, validateDocumentPart, generateReportModule,
} from '@shing.wong/sure-factor'

const issues = validateDocumentPart(component) // [] when safe to generate from
if (isDocumentPart(component)) {
  const source = generateReportModule(component) // report contract module
}
```

Guards follow a **closed scope grammar** with no implicit fallback:

- `.field` / `row.field` / `rows.field` — row scope, only when `data.shape` is
  `rows` (or `series`); an explicit array range such as `rows.amount` is a valid
  aggregate operand.
- `record.field` (and the legacy `data`/`series`/`item`/`fields`/`input`
  bindings) — the current record, available in any shape.
- `@field` / `root.field` — root (document/header) scope; `totals.field` is an
  explicit root namespace for server-recomputed totals. Neither is a projection.
- Raw numeric literals (`100`, `0.05`, `-3`); aggregates `sum:`, `sub:`, `mul:`,
  `div:`, `avg:` with comma-separated operands (`count` is a tolerated legacy
  alias, not one of the canonical five); and `ifpresent:Condition->Then` as the
  existence guard. The published entries' `sum(...)` / `count(...)` /
  `ifpresent(...)` call forms remain valid.

`P:` and `F:` are removed. A bare identifier, an unknown namespace, or a
row-scoped token without an active row context fails validation with
`SCOPE_INVALID` naming the offending token — sure-factor's mirror of
sure-document's `E_SCOPE_INVALID`. **A guard that references an undeclared
projection still fails loudly** with `UNKNOWN_PROJECTION`, naming the guard and
the missing name.

A report entry is a document part semantically, **not** a form. Pass its
catalog definition through `GenerateOptions.componentDefinition` (the report
YAML lives in `sure-store/components/`, not this package's catalog), and
`generateForTier` emits the part directly: a sure-ui `document` section around
the declared projection — a table with its `sure-table__*` cells, or a figure
for family `figure`. There is **no `<form>`, no `sure-form` wrapper and no
`btn-primary` submit** in that output.

The report's guard/projection contract is unchanged: `validateDocumentPart`
and `assertValidDocumentPart` still fail loudly for an invalid guard, and the
registry's `unpublishedBlocks` and class-coverage guards still check declared
blocks (including `form`/`buttons` on the published entries) against sure-ui's
`COMPONENTS`. None of those guards was weakened. `document` and `figure` blocks
ship in sure-ui from 0.3.6, so the styles are available to `compose()`.

## Tiers

Generation progresses through three quality tiers — same schema, different output depth:

| Feature | Vibe | Prototype | Production |
|---------|------|-----------|------------|
| Validation | Basic regex | Type + regex + DB constraints | Full + lookup datasets |
| Sanitization | Trim + escape | Full input pipeline | + DOMPurify for rich text |
| i18n | English | en + es | en + es + fr |
| Notifications | Inline | inline + toast + statusBar | All 4 modes |
| Audio | None | Error bell | Chime + speech |
| Security | Param queries | + CSRF | + Encryption + audit |
| State sync | — | — | sure-state + versioning |
| CSS themes | sure-ui compose (7 themes) | sure-ui compose (7 themes) | sure-ui compose (7 themes) |

## Sanitization Pipeline

Declarative step functions that compose into input and output pipelines:

```ts
import { sanitize, sanitizeInput, sanitizeOutput } from '@shing.wong/sure-factor/sanitize'

// Available steps: trim, lowercase, uppercase, stripNonDigits,
//   stripDirectionOverrides, stripZeroWidth, stripControl,
//   collapseWhitespace, htmlEscape, normalize(form), slice(n)

sanitize('  user@Example.COM  ', ['trim', 'lowercase', 'normalize(NFKC)'])
// → 'user@example.com'

sanitize('<script>alert("xss")</script>', ['htmlEscape'])
// → '&lt;script&gt;alert(&quot;xss&quot;)&lt;&#x2F;script&gt;'
```

### Rich text output

`sanitizeOutput(value, true)` filters rich text through a tag and attribute
allowlist rather than passing it through:

```ts
sanitizeOutput('<p>hi <strong>there</strong></p>', true)
// → '<p>hi <strong>there</strong></p>'

sanitizeOutput('<img src=x onerror=alert(1)>', true)
// → ''  (element dropped)

sanitizeOutput('<a href="javascript:alert(1)">x</a>', true)
// → '<a>x</a>'  (unsafe URL dropped)
```

Permitted elements are `a`, `b`, `blockquote`, `br`, `code`, `del`, `em`,
`h1`-`h6`, `hr`, `i`, `li`, `ol`, `p`, `pre`, `s`, `span`, `strong`, `sub`,
`sup`, `u` and `ul`, with `class`/`title` on any element and
`href`/`title`/`rel`/`target` on links. Everything else — including `table`,
`img`, `form` and every `on*` handler — is dropped. This was a pass-through
before 0.2.0; see [CHANGELOG.md](./CHANGELOG.md) before upgrading.

## Serialization

Convert between YAML, JSON, XML, and Markdown — useful for exporting catalog definitions:

```ts
import { convert, toYaml, toJson, fromJson, toMarkdown, toXml, fromXml } from '@shing.wong/sure-factor/serialize'

convert(yamlString, 'yaml', 'json')    // YAML → JSON
convert(jsonString, 'json', 'yaml')    // JSON → YAML
convert(yamlString, 'yaml', 'xml')     // YAML → XML
convert(xmlString, 'xml', 'md')        // XML → Markdown
```

## Store Generation

Generate a sure-state compatible store from a schema:

```ts
import { generateStore } from '@shing.wong/sure-factor/generate-store'

const store = generateStore({
  tableName: 'patients',
  columns: schema.tables[0]!.columns,
  tier: 'production',
  sync: 'server-first',
  versioning: true,
})

// store.interfaceCode — TypeScript interface
// store.apiCode — API client methods
// store.storeCode — sure-state createEntityStore call
// store.fullCode — complete file
```

## Client-target form and table options (0.8.4)

Generated `form` and `data-table` modules expose additive layout hooks used by
dense accounting screens:

```ts
// FormOptions (renderForm)
renderForm(spec, {
  layout: 'grid',      // 'stack' (default) | 'grid' | 'inline'
  hideTitle: true,     // default true for inline; keeps aria-label on <form>
  onChange, onSubmit,
})
```

`FieldSpec` adds `span?: 1 | 2 | 'full'` (full or textarea fields emit
`sure-form__field--wide`), `inputMode?: 'decimal' | 'numeric' | 'search' | 'text'`,
and optional `autocapitalize`/`autocomplete`/`spellcheck` metadata. `ColumnSpec`
adds `numeric?: boolean`, which right-aligns table headers/cells with `sure-num`
and sets `data-numeric="true"` on body cells. Omitting all new options
reproduces 0.8.3 output and behavior (apart from 0.9.0's explicit overrides and
default help-precedence fixes below).

## Host / IP literal fields and form overrides (0.9.0)

`host-address` is an explicit-selection-only catalog type for network
endpoints. It validates IPv4, IPv6 (including compressed/RFC 5952 forms and
IPv4-mapped addresses) and RFC 1123 hostnames without DNS or network I/O:

```ts
import { validateHostAddress } from '@shing.wong/sure-factor'

validateHostAddress('127.0.0.1')                    // { ok: true, value: '127.0.0.1', family: 'ipv4' }
validateHostAddress('web2')                         // { ok: false, code: 'INVALID_HOSTNAME' }
validateHostAddress('web2', { allowSingleLabel: true }) // ok
validateHostAddress('http://example.com')           // { ok: false, code: 'SCHEME_NOT_ALLOWED' }

const form = generateClientComponent(schema, {
  tier: 'production', component: 'form', exportName: 'HostForm',
  catalogTypeOverrides: { 'hosts.address': 'host-address' },
  fieldOverrides: {
    'hosts.address': {
      help: 'Host name or IP literal.',
      placeholder: '127.0.0.1 or example.com',
      hostAddress: { allowSingleLabel: true, allowPort: true },
    },
  },
})
```

The same `catalogTypeOverrides` / `fieldOverrides` keys work with
`generateForTier`. Generated client forms export `validateFormDetailed()`
(returning `{ valid, errors, fields: { name: { code, message } } }`) alongside
the compatible `validateForm()`; server routes apply the same validator via
Zod `.superRefine()`. Options include `allow` (families), `allowSingleLabel`,
`allowBrackets`, `allowPort`, `normalizeOutput` (`'none' | 'canonical'`) and
`maxLength`. Help precedence is `fieldOverrides.help` > column comment >
catalog preset, with no concatenation; `help: ''` suppresses help and its
`aria-describedby` reference.

## Formatting

Generated output can be formatted via Prettier:

```ts
import { formatCode, formatGeneratedOutput, formatGeneratedStoreOutput } from '@shing.wong/sure-factor/format'

const formatted = await formatGeneratedOutput(output)
// → same as output, but with formattedRoutes, formattedTemplate, etc.
```

## Assets

| Asset | Path | Description |
|-------|------|-------------|
| i18n | `catalog/assets/i18n/{en,es,fr}.json` | Locale strings for components |
| Audio | `catalog/assets/audio/` | Error bell, success chime, voice help (JS audio generators) |
| Lookup data | `catalog/assets/data/{icd10-codes,us-zip-codes}.json` | Validation datasets |
| Agent skill | `.opencode/skills/sure-factor/SKILL.md` | How an agent should drive this package |

Theme CSS is not vendored: `styles` is composed on demand from
[`@shing.wong/sure-ui`](https://github.com/ShingWong/sure-ui) — pass any of
its seven themes via `generateForTier(schema, { theme: 'forest' })`.

## Agent skill

The package ships an [OpenCode](https://opencode.ai) skill covering the parts of
this API that are not obvious from the signatures — scoping the DDL before
introspecting it, taking columns out of the schema rather than constructing
them, reading the catalog YAML instead of dumping the loader, and editing the
spec rather than the generated output.

Point OpenCode at it from your `opencode.json`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "skills": ["./node_modules/@shing.wong/sure-factor/.opencode/skills"]
}
```

Only the skill's name and description are loaded up front; the body is read when
the agent decides the skill applies. Its claims are executed by this package's
test suite, so it cannot drift from the code without a test failing.

It is plain Markdown — copy it anywhere you prefer to keep instructions, or
point the `skills` array at any local directory or HTTP catalog.

## Related Projects

| Project | Role |
|---------|------|
| **sure-ui** | Theme CSS + notification runtime for generated output |
| **sure-state** | Client-server state sync (Zustand + WebSocket) |
| **sure-gentic** | Agent framework for LLM-powered code generation |
| **sure-web-testing** | Browser testing via MCP for generated UIs |

## Development

```bash
git clone git@github.com:ShingWong/sure-factor.git
cd sure-factor
npm install
npm run build
npm test                 # 460 tests (435 unit + 25 Playwright)
npm run test:unit        # 435, no browser required
npm run test:e2e         # 25, needs `npx playwright install chromium`
npm run lint             # tsc --noEmit, includes test files
npm run verify           # lint + build + test + export check (what CI runs)
```

`npm run test:e2e` runs only the tests under `src/e2e/`, which drive a real
Chromium. `npm run test:unit` covers everything else and needs no browser.
