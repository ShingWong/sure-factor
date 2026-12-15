// SPDX-License-Identifier: MIT
// Regression tests: auth screens declare a `header` CSS class but are forms,
// not tables. The table heuristic must require row/cell roles.
import { describe, it, expect } from 'vitest'
import { introspectSchemaFromDdl } from './introspect.js'
import { generateForTier } from './generate.js'
import { generateClientComponent } from './generate-client.js'

const SCHEMA = introspectSchemaFromDdl(`
  CREATE TABLE users (
    id UUID PRIMARY KEY,
    email VARCHAR(255) NOT NULL,
    password VARCHAR(255) NOT NULL
  );
`)

describe('component classification: auth screens are forms, not tables', () => {
  for (const name of ['auth-login', 'auth-register', 'auth-reset-password']) {
    it(`${name} generates a client form module`, () => {
      const out = generateClientComponent(SCHEMA, {
        tier: 'prototype',
        component: name,
        exportName: 'AuthRenderer',
      })
      expect(out.module).toContain('export function renderForm(')
      expect(out.module).not.toContain('export function renderTable(')
      expect(out.module).toContain('sure-auth__form')
      expect(out.module).toContain('sure-auth__input')
    })

    it(`${name} generates a server form template`, () => {
      const out = generateForTier(SCHEMA, {
        tier: 'prototype',
        component: name,
        tableName: 'users',
      })
      expect(out.template).toContain('<form')
      expect(out.template).not.toContain('<table')
      expect(out.template).toContain('sure-auth__form')
    })
  }

  it('data-table remains a table on both targets', () => {
    const client = generateClientComponent(SCHEMA, {
      tier: 'prototype',
      component: 'data-table',
      exportName: 'TableRenderer',
    })
    expect(client.module).toContain('export function renderTable(')
    expect(client.module).not.toContain('export function renderForm(')

    const server = generateForTier(SCHEMA, {
      tier: 'prototype',
      component: 'data-table',
      tableName: 'users',
    })
    expect(server.template).toContain('<table')
    expect(server.template).not.toContain('<form')
  })
})
