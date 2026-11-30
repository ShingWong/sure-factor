# Handover — `sure-factor` invariant spec

> From: sure-master hub · To: `sure-factor` owner
> Project: `<sure-factor checkout>`
> Brain: `sure-factor` (`uuid 11628301-1b80-4ccb-990e-d428633b6fbe`,
> profile `long_term`, embed `lexical`)
> Wave: 2 · Status: handover

## Mission

Write the invariant spec for schema→UI generation: deterministic output, the type
catalog and tiers, validation/sanitization, i18n, serialization, generated
stores/clients, and the compatibility boundary with `sure-ui`.

## Brain-first

```js
tools.positronic_info({ dir: "<sure-factor checkout>" })
tools.positronic_recall({ dir: "<sure-factor checkout>", text: "type catalog tiers generation determinism validation sanitization sure-ui" })
tools.positronic_query({ dir: "<sure-factor checkout>", objects: true })
```

If empty, say so and continue. Use only this brain.

## Research inputs

- `README.md`, `catalog/types/*.yaml`, `catalog/components/*.yaml`,
  `src/introspect*`, `src/match*`, `src/generate*.ts`, `src/generate-client.ts`,
  `src/generate-store.ts`, `src/sanitize*`, `src/serialize*`, `src/format*`,
  tests, `COVERAGE.md`, package exports.
- Consumers: sure-mail settings, management console, sun-portal, plugin admin.
- `sure-ui` is the published component contract; record the tested range.

## Required invariants (minimum)

IDs `SURE-FACTOR-*`:

1. Deterministic generation: same schema + tier + options + catalog version →
   byte-identical output (stable ordering/formatting).
2. Unsupported column type/capability fails closed; no silent fallback to text.
3. Validation rules are derived from the matched type and tier; generated
   client/server validators agree.
4. Sanitization pipelines are ordered, documented and idempotent; output is
   escaped for its target (HTML/attribute/URL/SQL identifier as applicable).
5. i18n keys are complete for the selected tier; a missing key is an explicit
   error, not an empty label.
6. Generated UI uses published sure-ui classes/components; no private class
   names or inline palette hard-coding.
7. Generated client is framework-free and does not invent a runtime dependency.
8. The catalog stays generic: no product domain tables, wording, pricing or
   private schemas.
9. Serialization formats (HTML/CSS/JS/YAML/JSON/XML) round-trip or are explicitly
   one-way.
10. Every generation carries a traceability header (catalog/sure-ui versions) and
    a compatibility rule for breaking changes.
11. Coverage/demo evidence exists for every generated component kind; a skipped
    backend is not a pass.

## Deliverables

1. `docs/INVARIANTS.md` using the hub template.
2. `spec/invariants.yaml` with machine-readable entries.
3. `docs/HANDOVER.md` — this handover plus “what I did”.
4. Hub report: enforced vs specified, evidence gaps, sure-ui range, consumer
   assumptions, open questions, files changed.

## Constraints

- No commit/push. No product domain in the catalog. No new runtime deps.
- Do not claim deterministic output without a byte-level test.
- Use `example.com` in examples; no secrets/PII.
- `.positronic/` is initialized and ignored; do not delete it.

## Acceptance

- Determinism and fail-closed have negative tests.
- The sure-ui compatibility range is explicit.
- Every `hardened` claim links to evidence.

---

## What I did

**Date:** 2026-11-30 · **Agent:** sure-factor owner-agent (OpenCode subagent)

### Brain

`positronic_info` returned the `sure-factor` brain (profile `long_term`, embed
`lexical`, uuid `11628301-1b80-4ccb-990e-d428633b6fbe`). `positronic_recall` on
`"type catalog tiers determinism validation sanitization sure-ui"` returned
`total: 0`, and `positronic_query({ objects: true })` returned no results. The
brain is reachable but empty, so the spec is based on repository evidence. No
sure-master brain was used.

### What was produced

1. `docs/INVARIANTS.md` — the hub PART-SPEC shape: purpose, non-goals, owned and
   forbidden state, public contracts and error taxonomy, 16 `SURE-FACTOR-*`
   invariants, quantified bounds, failure matrix, security/privacy/licensing,
   sure-ui and Node ranges, test plan, 16 open items and a change log.
2. `spec/invariants.yaml` — the same 16 invariants and 16 open items in
   machine-readable form, including `sure_ui` `{tested: 0.3.8, minimum: 0.3.6,
   declared: ">=0.3.6 <0.4.0", manifest: "0.3.8"}` and the `node` range.
3. `docs/HANDOVER.md` — this file.

### Honest conformance result

- **Tested (3):** SF-007 framework-free client, SF-014 one-resource-per-call,
  SF-015 generated artifacts parse/execute.
- **Specified (13):** SF-001 determinism, SF-002 fail-closed, SF-003 validation
  parity, SF-004 sanitization, SF-005 i18n, SF-006 sure-ui classes, SF-008 store
  dependency, SF-009 generic catalog, SF-010 serialization, SF-011 traceability,
  SF-012 coverage/demos, SF-013 compatibility range, SF-016 sensitive types.
- **Hardened (0):** no invariant has the full negative/property/matrix evidence
  set.

The spec does **not** claim deterministic generation. There is no byte-level
test, and `loadAllTypesSync`/`loadAllTypes` currently iterate `readdirSync`
without sorting. The spec does **not** claim a generic catalog: several entries
are product-domain (`mail-search-filter`, `session-list`, `message-actions`,
`account-settings`) and several examples mention patients, insurance claims,
medication, mail clients or chat.

### Concrete gaps found (not only missing tests)

- `generateRoutes` uses production/prototype rules regardless of the requested
  tier; the client uses top-level `type.validation`; `output.validation` uses
  `tiers[tier]`. Three sources can disagree, and `minLength`/`lookup` are
  dropped server-side.
- `generateI18n` emits type keys only; the form template references
  `components.<name>.submitLabel`, which is absent from `output.i18n`. It also
  sets `label` to the machine type name and returns `{}` for an unknown locale.
- Client `htmlEscape` maps `'` to `&#x2F;` and never maps `/`; server maps `'` to
  `&#39;` and `/` to `&#x2F;`. The parity test's samples contain neither, so it
  passes.
- The generated route interpolates `tableName` into a single-quoted JS string
  without escaping; a table name containing `'` can break out.
- `security.encrypt` and the password contract are declarative only; the route
  returns sanitized password/SSN/EIN/card values.
- `introspectSchemaFromDdl` returns `{ tables: [] }` for unparseable DDL;
  `convert('not valid yaml', 'yaml', 'json')` returns `{}`. Both fail open.
- Private class names (`preview-panel*`, `mail-search-filter__chips`) reach
  output; the registry guard exempts anything that is not `sure-`/`btn-`/`msg-`.
- Generated routes import `express` and `zod` and stores import `sure-state`;
  none is declared as a peer, while the README says there are no peer
  dependencies.
- `package.json` pins sure-ui `0.3.8` exactly while `CHANGELOG.md` says `^0.3.6`;
  no version or Node matrix exists.
- CI runs `npm run verify` but not `build:demos`, so committed demos can go
  stale. Document-part demos are absent.

### Files changed

- `docs/INVARIANTS.md` (new)
- `spec/invariants.yaml` (new)
- `docs/HANDOVER.md` (new)

No product code, catalog YAML, tests, package manifest or workflow was modified.
No commit or push was made. `.positronic/` was not touched.

### Recommended next action

Fix the four critical conformance gaps before any `hardened` claim:
determinism (SF-001), fail-closed (SF-002), validation parity (SF-003), and
sensitive sinks (SF-016). Then add the sure-ui matrix (SF-013) and the
regenerate-demos CI check (SF-012).
