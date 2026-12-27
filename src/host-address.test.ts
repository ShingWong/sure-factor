// SPDX-License-Identifier: MIT
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join as joinPath } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { introspectSchemaFromDdl } from './introspect.js'
import type { ColumnInfo, SchemaInfo } from './introspect.js'
import {
  validateHostAddress,
  HOST_ADDRESS_ERROR_DEFAULTS,
  type HostAddressOptions,
  type HostAddressErrorCode,
} from './host-address.js'
import { loadAllTypesSync, matchColumnToTypeSync } from './match.js'
import { generateClientComponent, buildClientFields } from './generate-client.js'
import { generateForTier } from './generate.js'

interface HostFormModule {
  validateHostAddress: (input: string, options?: HostAddressOptions) => ReturnType<typeof validateHostAddress>
  validateForm: (spec: unknown, values: Record<string, string>) => Record<string, string>
  validateFormDetailed: (spec: unknown, values: Record<string, string>) => {
    valid: boolean
    errors: Record<string, string>
    fields: Record<string, { code: string; message: string }>
  }
  sanitizeForm: (spec: unknown, values: Record<string, string>) => Record<string, string>
  renderField: (
    field: Record<string, unknown>,
    value: string,
    error: string | undefined,
    busy: boolean,
    onChange: (name: string, value: string) => void,
  ) => FakeElement
  GENERATED_FIELDS: Array<Record<string, unknown>>
}

class FakeElement {
  readonly tagName: string
  readonly attrs: Record<string, string> = {}
  readonly children: Array<FakeElement | FakeText> = []
  className = ''
  value = ''
  constructor(tag: string) {
    this.tagName = tag
  }
  setAttribute(name: string, value: string): void {
    this.attrs[name] = String(value)
  }
  getAttribute(name: string): string | null {
    return this.attrs[name] ?? null
  }
  addEventListener(): void {}
  appendChild(child: FakeElement | FakeText): FakeElement | FakeText {
    this.children.push(child)
    return child
  }
  get text(): string {
    return this.children.map((child) => (child instanceof FakeText ? child.textContent : child.text)).join('')
  }
  find(tag: string): FakeElement | undefined {
    if (this.tagName === tag) return this
    for (const child of this.children) {
      if (child instanceof FakeElement) {
        const found = child.find(tag)
        if (found) return found
      }
    }
    return undefined
  }
  findAll(tag: string): FakeElement[] {
    const out: FakeElement[] = []
    if (this.tagName === tag) out.push(this)
    for (const child of this.children) {
      if (child instanceof FakeElement) out.push(...child.findAll(tag))
    }
    return out
  }
}

class FakeText {
  constructor(readonly textContent: string) {}
}

const DDL = 'CREATE TABLE hosts (id INTEGER PRIMARY KEY, address TEXT NOT NULL);'
const schema = introspectSchemaFromDdl(DDL)
const SELECT_ADDRESS = { 'hosts.address': 'host-address' }

let tmpDir: string
let moduleFile: string
let loaded: HostFormModule

beforeAll(async () => {
  const result = generateClientComponent(schema, {
    tier: 'production',
    component: 'form',
    exportName: 'HostForm',
    catalogTypeOverrides: SELECT_ADDRESS,
  })
  tmpDir = mkdtempSync(joinPath(tmpdir(), 'sure-factor-host-'))
  const src = joinPath(tmpDir, 'mod.ts')
  writeFileSync(src, result.module)
  const res = spawnSync(joinPath(process.cwd(), 'node_modules/.bin/tsc'), [
    '--outDir', tmpDir,
    '--skipLibCheck',
    '--target', 'es2022',
    '--module', 'esnext',
    '--lib', 'es2022,dom',
    '--strict',
    src,
  ], { encoding: 'utf-8' })
  if (res.status !== 0) throw new Error(`tsc rejected generated host module:\n${res.stdout}\n${res.stderr}`)
  const compiled = joinPath(tmpDir, 'mod.mjs')
  writeFileSync(compiled, readFileSync(joinPath(tmpDir, 'mod.js'), 'utf8'))
  loaded = (await import(pathToFileURL(compiled).href)) as HostFormModule
}, 60000)

afterAll(() => {
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true })
})

const VALID_CASES: Array<[string, HostAddressOptions | undefined, string]> = [
  ['127.0.0.1', undefined, 'ipv4'],
  ['::1', undefined, 'ipv6'],
  ['::ffff:192.0.2.128', undefined, 'ipv6'],
  ['mx1.fcsllc.us', undefined, 'hostname'],
  ['web2', { allowSingleLabel: true }, 'hostname'],
  ['10.0.0.1:22', { allowPort: true }, 'ipv4'],
  ['[::1]', { allowBrackets: true }, 'ipv6'],
  ['[::1]:22', { allowBrackets: true, allowPort: true }, 'ipv6'],
  ['0.0.0.0', undefined, 'ipv4'],
  ['255.255.255.255', undefined, 'ipv4'],
  ['  127.0.0.1  ', undefined, 'ipv4'],
  ['2001:0DB8:0000:0000:0000:0000:0000:0001', { normalizeOutput: 'canonical' }, 'ipv6'],
]

const REJECT_CASES: Array<[string, HostAddressOptions | undefined, HostAddressErrorCode]> = [
  ['', undefined, 'EMPTY'],
  ['   ', undefined, 'EMPTY'],
  ['999.0.0.1', undefined, 'INVALID_IPV4'],
  ['01.02.03.04', undefined, 'INVALID_IPV4'],
  ['256.1.1.1', undefined, 'INVALID_IPV4'],
  ['1.2.3', undefined, 'INVALID_HOSTNAME'],
  ['12345', undefined, 'INVALID_HOSTNAME'],
  ['example.com.', undefined, 'INVALID_HOSTNAME'],
  ['web2', undefined, 'INVALID_HOSTNAME'],
  ['a..b', undefined, 'INVALID_HOSTNAME'],
  ['bad_host', undefined, 'INVALID_HOSTNAME'],
  ['café.example', undefined, 'INVALID_HOSTNAME'],
  [':22', { allowPort: true }, 'INVALID_HOSTNAME'],
  ['web2:22', { allowPort: true }, 'INVALID_HOSTNAME'],
  ['::192.0.2.1', undefined, 'INVALID_IPV6'],
  ['2001:db8::192.0.2.1', undefined, 'INVALID_IPV6'],
  ['fe80::1%eth0', undefined, 'INVALID_IPV6'],
  [':::', undefined, 'INVALID_IPV6'],
  ['1::2::3', undefined, 'INVALID_IPV6'],
  ['http://example.com', undefined, 'SCHEME_NOT_ALLOWED'],
  ['user@example.com', undefined, 'USERINFO_NOT_ALLOWED'],
  ['example.com/path', undefined, 'PATH_NOT_ALLOWED'],
  ['example.com?x=1', undefined, 'PATH_NOT_ALLOWED'],
  ['example.com#frag', undefined, 'PATH_NOT_ALLOWED'],
  ['123 Main St, Springfield, IL 62701', undefined, 'WHITESPACE_NOT_ALLOWED'],
  ['10.0.0.1:22', undefined, 'PORT_NOT_ALLOWED'],
  ['10.0.0.1:', { allowPort: true }, 'INVALID_PORT'],
  ['host:0', { allowPort: true }, 'INVALID_PORT'],
  ['host:65536', { allowPort: true }, 'INVALID_PORT'],
  ['host:022', { allowPort: true }, 'INVALID_PORT'],
  ['host:22a', { allowPort: true }, 'INVALID_PORT'],
  ['[::1]', undefined, 'INVALID_BRACKETS'],
  ['[example.com]', { allowBrackets: true }, 'INVALID_BRACKETS'],
  ['127.0.0.1', { allow: ['hostname'] }, 'FAMILY_NOT_ALLOWED'],
  ['example.com', { maxLength: 5 }, 'TOO_LONG'],
  ['a'.repeat(64) + '.com', undefined, 'INVALID_HOSTNAME'],
  [`${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(62)}`, undefined, 'INVALID_HOSTNAME'],
]

describe('validateHostAddress: deterministic corpus', () => {
  it('accepts all valid families and returns expected values/families', () => {
    for (const [input, options, family] of VALID_CASES) {
      const result = validateHostAddress(input, options)
      expect(result.ok, `${JSON.stringify(input)} should be valid`).toBe(true)
      if (result.ok) expect(result.family, input).toBe(family)
    }
  })

  it('accepts the 63-char label inside a multi-label FQDN and 253-char FQDN', () => {
    const label63 = 'a'.repeat(63)
    expect(validateHostAddress(`${label63}.com`).ok).toBe(true)
    // Construct an exact 253-char valid multi-label FQDN.
    const exact = `${'a'.repeat(49)}.${'b'.repeat(49)}.${'c'.repeat(49)}.${'d'.repeat(49)}.${'e'.repeat(53)}`
    expect(exact.length).toBe(253)
    expect(validateHostAddress(exact).ok).toBe(true)
    expect(validateHostAddress(`${exact}x`).ok).toBe(false)
  })

  it('rejects all invalid inputs with their exact codes', () => {
    for (const [input, options, code] of REJECT_CASES) {
      const result = validateHostAddress(input, options)
      expect(result.ok, `${JSON.stringify(input)} should fail`).toBe(false)
      if (!result.ok) expect(result.code, JSON.stringify(input)).toBe(code)
    }
  })

  it('normalizes canonical hostname/IPv6 values and preserves ports/brackets', () => {
    expect(validateHostAddress('  Example.COM  ', { normalizeOutput: 'canonical' }))
      .toEqual({ ok: true, value: 'example.com', family: 'hostname' })
    expect(validateHostAddress('[2001:0DB8::1]:2222', {
      allowBrackets: true, allowPort: true, normalizeOutput: 'canonical',
    })).toEqual({ ok: true, value: '[2001:db8::1]:2222', family: 'ipv6' })
    expect(validateHostAddress('::FFFF:C000:0280', { normalizeOutput: 'canonical' }))
      .toEqual({ ok: true, value: '::ffff:192.0.2.128', family: 'ipv6' })
    expect(validateHostAddress('10.0.0.1:22', { allowPort: true }))
      .toEqual({ ok: true, value: '10.0.0.1:22', family: 'ipv4' })
    expect(validateHostAddress('Example.COM')).toEqual({ ok: true, value: 'Example.COM', family: 'hostname' })
  })

  it('clamps maxLength above protocol bounds and rejects invalid runtime values', () => {
    expect(validateHostAddress('example.com', { maxLength: 999 })).toEqual({ ok: true, value: 'example.com', family: 'hostname' })
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => validateHostAddress('example.com', { maxLength: bad })).toThrow(/maxLength/)
    }
  })

  it('exports default messages for every code and a pure helper', () => {
    for (const code of [
      'EMPTY', 'TOO_LONG', 'SCHEME_NOT_ALLOWED', 'WHITESPACE_NOT_ALLOWED', 'USERINFO_NOT_ALLOWED',
      'PATH_NOT_ALLOWED', 'INVALID_BRACKETS', 'PORT_NOT_ALLOWED', 'INVALID_PORT', 'FAMILY_NOT_ALLOWED',
      'INVALID_IPV4', 'INVALID_IPV6', 'INVALID_HOSTNAME',
    ]) {
      expect(HOST_ADDRESS_ERROR_DEFAULTS[code as HostAddressErrorCode]).toBeTruthy()
    }
  })
})

describe('host-address catalog entry and selection', () => {
  const column = (columnName: string, dataType = 'text', maxLength: number | null = null): ColumnInfo => ({
    columnName, dataType, isNullable: true, maxLength, defaultValue: null, isPrimaryKey: false, foreignKey: null,
  })

  it('ships as an explicit-selection-only kebab-case catalog type with all tiers', () => {
    const types = loadAllTypesSync()
    const host = types.find((type) => type.name === 'host-address')!
    expect(host).toBeTruthy()
    expect(host.match?.sql).toBeUndefined()
    expect(Object.keys(host.tiers ?? {}).sort()).toEqual(['production', 'prototype', 'vibe'])
    expect(host.ui).toEqual({ inputMode: 'text', autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false' })
    expect(host.hints?.en?.placeholder).toBe('example.com or 192.0.2.10')
    expect(host.validation?.maxLength).toBe(253)
    for (const locale of ['en', 'es', 'fr']) {
      const codes = host.hints?.[locale]?.error?.codes ?? {}
      for (const code of Object.keys(HOST_ADDRESS_ERROR_DEFAULTS)) {
        expect(codes[code as HostAddressErrorCode], `${locale}.${code}`).toBeTruthy()
      }
    }
    expect(types.length).toBe(22)
  })

  it('does not auto-match host-address and leaves us-address matching intact', () => {
    const types = loadAllTypesSync()
    expect(matchColumnToTypeSync(column('address', 'varchar', 255), types, 'production')!.type.name).toBe('us-address')
    expect(matchColumnToTypeSync(column('billing_address', 'varchar', 255), types, 'production')!.type.name).toBe('us-address')
    expect(matchColumnToTypeSync(column('street', 'varchar', 255), types, 'production')!.type.name).toBe('us-address')
    expect(matchColumnToTypeSync(column('hostname', 'text'), types, 'production')!.type.name).not.toBe('host-address')
  })

  it('supports ColumnInfo.catalogType, catalogTypeOverrides precedence and fail-closed keys', () => {
    const types = loadAllTypesSync()
    const explicitSchema: SchemaInfo = {
      tables: [{
        tableName: 'hosts',
        schema: 'public',
        columns: [{ ...column('address'), catalogType: 'host-address' }],
      }],
    }
    const fields = buildClientFields(explicitSchema, { tier: 'production', component: 'form', exportName: 'X' }, {
      name: 'form', cssClasses: {},
    })
    expect(fields[0]!.type).toBe('host-address')
    expect(fields[0]!.help).toBe('Hostname or IPv4/IPv6 address.')
    expect(fields[0]!.hints.placeholder).toBe('example.com or 192.0.2.10')

    const schemaBoth: SchemaInfo = {
      tables: [{ tableName: 'hosts', schema: 'public', columns: [{ ...column('address'), catalogType: 'us-address' }] }],
    }
    const overridden = buildClientFields(schemaBoth, {
      tier: 'production', component: 'form', exportName: 'X',
      catalogTypeOverrides: { 'hosts.address': 'host-address' },
    }, { name: 'form', cssClasses: {} })
    expect(overridden[0]!.type).toBe('host-address')

    expect(() => generateClientComponent(schema, {
      tier: 'production', component: 'form', exportName: 'X',
      catalogTypeOverrides: { 'hosts.nope': 'host-address' },
    })).toThrow(/Unknown column/)
    expect(() => generateClientComponent(schema, {
      tier: 'production', component: 'form', exportName: 'X',
      catalogTypeOverrides: { 'hosts.address': 'missing-type' },
    })).toThrow(/Unknown catalog type/)
    expect(() => generateClientComponent(schema, {
      tier: 'production', component: 'form', exportName: 'X',
      fieldOverrides: { 'hosts.address': { catalogType: 'host-address' } as never },
    })).toThrow(/Unknown field override option/)
    expect(() => generateClientComponent(schema, {
      tier: 'production', component: 'form', exportName: 'X',
      fieldOverrides: { 'hosts.address': { maxLength: 0 } },
    })).toThrow(/maxLength/)
    expect(() => generateClientComponent(schema, {
      tier: 'production', component: 'form', exportName: 'X',
      fieldOverrides: { 'hosts.address': { hostAddress: { allowSingleLabel: 'yes' } as never } },
    })).toThrow()
    expect(() => generateClientComponent(schema, {
      tier: 'production', component: 'form', exportName: 'X',
      fieldOverrides: { 'hosts.address': { maxLength: 100, hostAddress: { maxLength: 50 } } },
    })).toThrow(/Conflicting maxLength/)
    expect(() => generateClientComponent(schema, {
      tier: 'production', component: 'form', exportName: 'X',
      fieldOverrides: { 'hosts.address': { maxLength: 100, hostAddress: { maxLength: 100 } } },
    })).not.toThrow()
    expect(() => generateForTier(schema, {
      tier: 'production', component: 'form', tableName: 'hosts',
      fieldOverrides: { 'other.address': { help: 'ignored' }, 'hosts.missing': { help: 'x' } },
    })).toThrow(/Unknown column/)
    expect(() => generateForTier(schema, {
      tier: 'production', component: 'form', tableName: 'hosts',
      fieldOverrides: { 'other.address': { help: 'ignored' } },
    })).not.toThrow()
  })

  it('keeps us-address presets unchanged for postal columns', () => {
    const postal = introspectSchemaFromDdl(`CREATE TABLE contacts (billing_address VARCHAR(200), street VARCHAR(200));`)
    const result = generateClientComponent(postal, { tier: 'production', component: 'form', exportName: 'ContactForm' })
    for (const name of ['billing_address', 'street']) {
      const field = result.fields.find((candidate) => candidate.name === name)!
      expect(field.type, name).toBe('us-address')
      expect(field.help, name).toBe('Street address, city, state, and ZIP code')
      expect(field.hints.placeholder, name).toBe('123 Main St, Springfield, IL 62701')
    }
  })

  it('applies predecessor help precedence without joining with an em dash', () => {
    const withComment = introspectSchemaFromDdl(`CREATE TABLE c (address TEXT);
COMMENT ON COLUMN c.address IS 'Address
Own help.';`)
    const result = generateClientComponent(withComment, {
      tier: 'production', component: 'form', exportName: 'X',
      catalogTypeOverrides: { 'c.address': 'host-address' },
    })
    const field = result.fields[0]!
    expect(field.help).toBe('Own help.')
    expect(field.help).not.toContain('—')
    expect(field.help).not.toContain('Hostname or IPv4/IPv6 address.')
  })
})

describe('generated host-address form: validation, overrides and i18n', () => {
  const baseField = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    name: 'f',
    label: 'Host',
    required: true,
    control: 'text',
    type: 'host-address',
    inputMode: 'text',
    autocapitalize: 'none',
    autocomplete: 'off',
    spellcheck: 'false',
    sanitize: ['trim'],
    source: null,
    validation: { maxLength: 253 },
    hints: {
      placeholder: 'example.com or 192.0.2.10',
      help: 'Hostname or IPv4/IPv6 address.',
      error: {
        required: 'Host or IP address is required',
        codes: { ...HOST_ADDRESS_ERROR_DEFAULTS },
      },
    },
    ...extra,
  })

  it('runs the same validator inline and returns result parity', () => {
    for (const [input, options, family] of VALID_CASES) {
      const expected = validateHostAddress(input, options)
      const actual = loaded.validateHostAddress(input, options)
      expect(actual, input).toEqual(expected)
      if (actual.ok) expect(actual.family).toBe(family)
    }
    for (const [input, options, code] of REJECT_CASES) {
      expect(loaded.validateHostAddress(input, options), input).toEqual(validateHostAddress(input, options))
      const result = loaded.validateHostAddress(input, options)
      if (!result.ok) expect(result.code).toBe(code)
    }
  })

  it('validateFormDetailed returns code+message and validateForm stays message-only', () => {
    const field = baseField()
    const spec = { id: 't', title: 'T', fields: [field] }
    const ok = loaded.validateFormDetailed(spec, { f: '127.0.0.1' })
    expect(ok).toEqual({ valid: true, errors: {}, fields: {} })
    const bad = loaded.validateFormDetailed(spec, { f: '999.0.0.1' })
    expect(bad.valid).toBe(false)
    expect(bad.fields.f).toEqual({
      code: 'INVALID_IPV4',
      message: HOST_ADDRESS_ERROR_DEFAULTS.INVALID_IPV4,
    })
    expect(bad.errors).toEqual({ f: HOST_ADDRESS_ERROR_DEFAULTS.INVALID_IPV4 })
    expect(loaded.validateForm(spec, { f: '999.0.0.1' })).toEqual(bad.errors)

    const emptyRequired = loaded.validateFormDetailed(spec, { f: '' })
    expect(emptyRequired.valid).toBe(false)
    expect(emptyRequired.fields.f).toEqual({ code: 'EMPTY', message: 'Host or IP address is required' })
    const emptyOptional = loaded.validateFormDetailed(
      { id: 't', title: 'T', fields: [baseField({ required: false })] },
      { f: '' },
    )
    expect(emptyOptional).toEqual({ valid: true, errors: {}, fields: {} })
  })

  it('applies hostAddress options and canonical sanitization', () => {
    const singleLabel = baseField({ hostAddress: { allowSingleLabel: true } })
    expect(loaded.validateFormDetailed({ id: 't', title: 'T', fields: [singleLabel] }, { f: 'web2' }).valid).toBe(true)
    const port = baseField({ hostAddress: { allowPort: true } })
    expect(loaded.validateFormDetailed({ id: 't', title: 'T', fields: [port] }, { f: '10.0.0.1:22' }).valid).toBe(true)
    expect(loaded.validateFormDetailed({ id: 't', title: 'T', fields: [baseField()] }, { f: '10.0.0.1:22' }).fields.f?.code)
      .toBe('PORT_NOT_ALLOWED')
    const canonical = baseField({ hostAddress: { normalizeOutput: 'canonical' } })
    expect(loaded.sanitizeForm({ id: 't', title: 'T', fields: [canonical] }, { f: '  Example.COM  ' }).f).toBe('example.com')
    expect(loaded.sanitizeForm({ id: 't', title: 'T', fields: [canonical] }, { f: '  bad_host  ' }).f).toBe('bad_host')
  })

  it('uses localized code messages from the selected locale', () => {
    const generated = generateClientComponent(schema, {
      tier: 'production', component: 'form', exportName: 'HostFormFr',
      locale: 'fr', catalogTypeOverrides: SELECT_ADDRESS,
    })
    const address = generated.fields.find((field) => field.name === 'address')!
    expect(address.hints.error?.codes?.INVALID_IPV4).toContain('IPv4')
    expect(address.hints.error?.codes?.INVALID_IPV4).toContain('Saisissez')
    expect(generated.module).toContain('Saisissez une adresse IPv4 valide')
    expect(generateClientComponent(schema, {
      tier: 'production', component: 'form', exportName: 'HostFormDe', locale: 'de', catalogTypeOverrides: SELECT_ADDRESS,
    }).fields.find((field) => field.name === 'address')!.hints.error?.codes?.INVALID_IPV4)
      .toBe(HOST_ADDRESS_ERROR_DEFAULTS.INVALID_IPV4)
  })

  it('emits UI metadata and resolves help/placeholder/maxLength overrides', () => {
    const generated = generateClientComponent(schema, {
      tier: 'production', component: 'form', exportName: 'HostFormOverrides',
      catalogTypeOverrides: SELECT_ADDRESS,
      fieldOverrides: {
        'hosts.address': {
          help: 'Host name or IP literal.',
          placeholder: '127.0.0.1 or example.com',
          maxLength: 200,
          hostAddress: { allowSingleLabel: true, allowPort: true },
        },
      },
    })
    const field = generated.fields.find((candidate) => candidate.name === 'address')!
    expect(field.type).toBe('host-address')
    expect(field.help).toBe('Host name or IP literal.')
    expect(field.hints.placeholder).toBe('127.0.0.1 or example.com')
    expect(field.hints.help).toBe('Host name or IP literal.')
    expect(field.validation.maxLength).toBe(200)
    expect(field.hostAddress).toEqual({ allowSingleLabel: true, allowPort: true, maxLength: 200 })
    expect(field.inputMode).toBe('text')
    expect(field.autocapitalize).toBe('none')
    expect(field.autocomplete).toBe('off')
    expect(field.spellcheck).toBe('false')
    expect(field.hints.error?.codes?.INVALID_IPV4).toBeTruthy()
  })

  it('renders metadata and respects help/hints, suppression and ARIA exactly', () => {
    const previousDocument = (globalThis as { document?: unknown }).document
    ;(globalThis as { document?: unknown }).document = {
      createElement: (tag: string) => new FakeElement(tag),
      createTextNode: (text: string) => new FakeText(text),
    }
    try {
      const field = baseField({ name: 'f', label: 'Address' })
      const root = loaded.renderField(field, '127.0.0.1', undefined, false, () => {})
      const input = root.find('input')!
      expect(input.attrs.inputmode).toBe('text')
      expect(input.attrs.autocapitalize).toBe('none')
      expect(input.attrs.autocomplete).toBe('off')
      expect(input.attrs.spellcheck).toBe('false')
      expect(input.attrs.maxlength).toBe('253')
      expect(input.attrs['aria-describedby']).toBe('field-f-help')
      const help = root.findAll('div').find((div) => div.attrs.id === 'field-f-help')
      expect(help?.text).toBe('Hostname or IPv4/IPv6 address.')

      const overridden = loaded.renderField(
        baseField({ help: 'Host name or IP literal.', hints: { placeholder: '', help: 'host', error: { required: 'req' } } }),
        '', 'required', false, () => {},
      )
      const overriddenInput = overridden.find('input')!
      expect(overriddenInput.attrs['aria-describedby']).toBe('field-f-error')
      expect(overridden.findAll('div').some((div) => div.attrs.id === 'field-f-help')).toBe(false)

      const suppressed = loaded.renderField(
        baseField({ help: '', hints: { placeholder: '', help: 'preset must not render', error: { required: 'req' } } }),
        '', undefined, false, () => {},
      )
      const suppressedInput = suppressed.find('input')!
      expect(suppressedInput.attrs['aria-describedby']).toBeUndefined()
      expect(suppressed.findAll('div').some((div) => div.attrs.id === 'field-f-help')).toBe(false)
      expect(suppressed.text).not.toContain('preset must not render')

      const portField = baseField({ hostAddress: { allowPort: true }, validation: { maxLength: 253 } })
      expect(loaded.renderField(portField, '', undefined, false, () => {}).find('input')!.attrs.maxlength).toBeUndefined()
      const bracketField = baseField({ hostAddress: { allowBrackets: true } })
      expect(loaded.renderField(bracketField, '', undefined, false, () => {}).find('input')!.attrs.maxlength).toBeUndefined()
      const nullMax = baseField({ validation: { maxLength: null } })
      expect(loaded.renderField(nullMax, '', undefined, false, () => {}).find('input')!.attrs.maxlength).toBeUndefined()
      const overrideMax = baseField({ hostAddress: { maxLength: 100 }, validation: { maxLength: 100 } })
      expect(loaded.renderField(overrideMax, '', undefined, false, () => {}).find('input')!.attrs.maxlength).toBeUndefined()
    } finally {
      if (previousDocument === undefined) delete (globalThis as { document?: unknown }).document
      else (globalThis as { document?: unknown }).document = previousDocument
    }
  })

  it('builds field specs with the correct default maxLength and metadata', () => {
    const generated = generateClientComponent(schema, {
      tier: 'production', component: 'form', exportName: 'HostFormDefault', catalogTypeOverrides: SELECT_ADDRESS,
    })
    const field = generated.fields.find((candidate) => candidate.name === 'address')!
    expect(field.validation.maxLength).toBe(253)
    expect(field.hostAddress).toBeUndefined()
    expect(field.hints.error?.codes?.INVALID_IPV6).toBeTruthy()
  })
})

describe('server template, i18n and Zod parity', () => {
  const makeServer = (options: HostAddressOptions | undefined, locale?: string) =>
    generateForTier(schema, {
      tier: 'production', component: 'form', tableName: 'hosts', locale,
      catalogTypeOverrides: SELECT_ADDRESS,
      ...(options ? { fieldOverrides: { 'hosts.address': { hostAddress: options } } } : {}),
    })

  function executeZod(routes: string, value: string | undefined): { ok: boolean; code?: string; message?: string } {
    const startMarker = 'export const createSchema = z.object({'
    const start = routes.indexOf(startMarker)
    const end = routes.indexOf('\n})\n\nexport const createSanitizer', start)
    if (start < 0 || end < 0) throw new Error('could not locate generated createSchema')
    const body = routes.slice(start + startMarker.length, end)
    const mockString = () => {
      const schema: { refineFn?: (value: string, ctx: { addIssue: (issue: { params?: { code?: string }; message?: string }) => void }) => void } = {}
      return {
        regex() { return this },
        max() { return this },
        superRefine(fn: NonNullable<typeof schema.refineFn>) { schema.refineFn = fn; return schema },
        get refineFn() { return schema.refineFn },
      }
    }
    const z = {
      ZodIssueCode: { custom: 'custom' },
      string: mockString,
      object(shape: Record<string, { refineFn?: (value: string, ctx: { addIssue: (issue: { params?: { code?: string }; message?: string }) => void }) => void }>) {
        return {
          safeParse(input: Record<string, unknown>) {
            const issues: Array<{ params?: { code?: string }; message?: string }> = []
            for (const [key, field] of Object.entries(shape)) {
              if (field.refineFn) field.refineFn(String(input[key] ?? ''), { addIssue: (issue) => issues.push(issue) })
            }
            return { success: issues.length === 0, error: { issues } }
          },
        }
      },
    }
    const factory = new Function('z', 'validateHostAddress', 'HOST_ADDRESS_MESSAGES', `return ({${body}});`)
    const shape = factory(z, loaded.validateHostAddress, { ...HOST_ADDRESS_ERROR_DEFAULTS }) as Record<string, { refineFn?: (value: string, ctx: { addIssue: (issue: { params?: { code?: string }; message?: string }) => void }) => void }>
    const parsed = z.object(shape).safeParse({ address: value ?? '' })
    return parsed.success
      ? { ok: true }
      : { ok: false, code: parsed.error.issues[0]?.params?.code, message: parsed.error.issues[0]?.message }
  }

  it('emits the shared validator import, superRefine, localized message map and optional-empty bypass', () => {
    const generated = makeServer(undefined, 'fr')
    expect(generated.routes).toContain("import { validateHostAddress } from 'sure-factor/host-address'")
    expect(generated.routes).toContain('.superRefine((value, ctx)')
    expect(generated.routes).toContain('params: { code: result.code }')
    expect(generated.routes).toContain('Saisissez une adresse IPv4 valide')
    expect(generated.i18n['types.host-address.error.codes.INVALID_IPV4']).toContain('Saisissez')
    const optionalSchema = introspectSchemaFromDdl('CREATE TABLE hosts (id INTEGER PRIMARY KEY, address TEXT);')
    const optionalRoutes = generateForTier(optionalSchema, {
      tier: 'production', component: 'form', tableName: 'hosts', catalogTypeOverrides: SELECT_ADDRESS,
    }).routes
    expect(optionalRoutes).toContain("if (result.code === 'EMPTY') return;")
  })

  it('emits metadata, override help/placeholder and localized help suppression in the server template', () => {
    const generated = generateForTier(schema, {
      tier: 'production', component: 'form', tableName: 'hosts',
      catalogTypeOverrides: SELECT_ADDRESS,
      fieldOverrides: { 'hosts.address': { help: 'Host name or IP literal.', placeholder: '127.0.0.1 or example.com' } },
    })
    const line = generated.template.split('\n').find((l) => l.includes('id="address"'))!
    expect(line).toContain('inputmode="text"')
    expect(line).toContain('autocapitalize="none"')
    expect(line).toContain('autocomplete="off"')
    expect(line).toContain('spellcheck="false"')
    expect(line).toContain('maxlength="253"')
    expect(generated.i18n['fields.1.help']).toBe('Host name or IP literal.')
    expect(generated.i18n['fields.1.placeholder']).toBe('127.0.0.1 or example.com')

    const suppressed = generateForTier(schema, {
      tier: 'production', component: 'form', tableName: 'hosts',
      catalogTypeOverrides: SELECT_ADDRESS,
      fieldOverrides: { 'hosts.address': { help: '' } },
    })
    expect(suppressed.i18n['fields.1.help']).toBe('')
    expect(suppressed.template).not.toContain('i18n &quot;fields.1.help&quot;')

    const portTemplate = makeServer({ allowPort: true }).template
    const portLine = portTemplate.split('\n').find((l) => l.includes('id="address"'))!
    expect(portLine).not.toContain('maxlength=')
  })

  it('has 3-way parity across helper, generated client and generated server Zod logic', () => {
    const corpus: Array<[string, HostAddressOptions | undefined, boolean, string?]> = [
      ...VALID_CASES.map(([input, options, ]) => [input, options, true] as [string, HostAddressOptions | undefined, boolean]),
      ...REJECT_CASES.map(([input, options, code], index) =>
        [input, options, false, index === 0 || index === 1 ? 'EMPTY' : code] as [string, HostAddressOptions | undefined, boolean, string]),
    ]
    const routeCache = new Map<string, string>()
    for (const [input, options, expectedOk, expectedCode] of corpus) {
      const key = JSON.stringify(options ?? null)
      let route = routeCache.get(key)
      if (!route) {
        route = makeServer(options).routes
        routeCache.set(key, route)
      }
      const helperResult = validateHostAddress(input, options)
      const clientField = {
        name: 'address', label: 'Address', required: true, control: 'text', type: 'host-address',
        sanitize: ['trim'], source: null,
        validation: { maxLength: 253 },
        hints: {
          placeholder: 'example.com or 192.0.2.10',
          help: 'Hostname or IPv4/IPv6 address.',
          error: { required: 'Host or IP address is required', codes: { ...HOST_ADDRESS_ERROR_DEFAULTS } },
        },
        ...(options ? { hostAddress: options } : {}),
      }
      const clientResult = loaded.validateFormDetailed({ id: 't', title: 'T', fields: [clientField] }, { address: input })
      const serverResult = executeZod(route, input)

      expect(helperResult.ok, `helper ${JSON.stringify(input)}`).toBe(expectedOk)
      if (!helperResult.ok) expect(helperResult.code).toBe(expectedCode)
      expect(clientResult.valid, `client ${JSON.stringify(input)}`).toBe(expectedOk)
      if (!expectedOk) expect(clientResult.fields.address?.code, `client code ${JSON.stringify(input)}`).toBe(expectedCode)
      expect(serverResult.ok, `server ${JSON.stringify(input)}`).toBe(expectedOk)
      if (!expectedOk) {
        expect(serverResult.code, `server code ${JSON.stringify(input)}`).toBe(expectedCode)
        expect(serverResult.message).toBeTruthy()
      }
    }
  })

  it('matches optional-empty and required-empty server/client behavior', () => {
    const requiredRoutes = makeServer(undefined).routes
    expect(executeZod(requiredRoutes, '')).toEqual({
      ok: false, code: 'EMPTY', message: HOST_ADDRESS_ERROR_DEFAULTS.EMPTY,
    })
    const optionalSchema = introspectSchemaFromDdl('CREATE TABLE hosts (id INTEGER PRIMARY KEY, address TEXT);')
    const optionalRoutes = generateForTier(optionalSchema, {
      tier: 'production', component: 'form', tableName: 'hosts', catalogTypeOverrides: SELECT_ADDRESS,
    }).routes
    expect(executeZod(optionalRoutes, '')).toEqual({ ok: true })
  })
})
