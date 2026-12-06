import { describe, it, expect } from 'vitest'
import { introspectSchema, introspectSchemaFromDdl } from './introspect.js'

describe('introspectSchemaFromDdl', () => {
  it('parses a simple CREATE TABLE', () => {
    const ddl = `CREATE TABLE users (
      id SERIAL PRIMARY KEY,
      email VARCHAR(255) NOT NULL,
      name VARCHAR(100) NOT NULL,
      zip VARCHAR(10)
    );`
    const schema = introspectSchemaFromDdl(ddl)
    expect(schema.tables).toHaveLength(1)
    expect(schema.tables[0]!.tableName).toBe('users')
    expect(schema.tables[0]!.schema).toBe('public')
  })

  it('parses all column types correctly', () => {
    const ddl = `CREATE TABLE types_test (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      age INTEGER,
      active BOOLEAN DEFAULT true,
      uid UUID NOT NULL,
      bio TEXT,
      metadata JSON,
      created_at DATE DEFAULT CURRENT_DATE
    );`
    const schema = introspectSchemaFromDdl(ddl)
    const cols = schema.tables[0]!.columns
    expect(cols).toHaveLength(8)

    expect(cols[0]!.columnName).toBe('id')
    expect(cols[0]!.dataType).toBe('integer')
    expect(cols[0]!.isPrimaryKey).toBe(true)

    expect(cols[1]!.columnName).toBe('name')
    expect(cols[1]!.dataType).toBe('varchar')
    expect(cols[1]!.maxLength).toBe(100)
    expect(cols[1]!.isNullable).toBe(false)

    expect(cols[2]!.columnName).toBe('age')
    expect(cols[2]!.dataType).toBe('integer')
    expect(cols[2]!.isNullable).toBe(true)

    expect(cols[3]!.columnName).toBe('active')
    expect(cols[3]!.dataType).toBe('boolean')

    expect(cols[4]!.columnName).toBe('uid')
    expect(cols[4]!.dataType).toBe('uuid')

    expect(cols[5]!.columnName).toBe('bio')
    expect(cols[5]!.dataType).toBe('text')
    expect(cols[5]!.maxLength).toBeNull()

    expect(cols[6]!.columnName).toBe('metadata')
    expect(cols[6]!.dataType).toBe('json')

    expect(cols[7]!.columnName).toBe('created_at')
    expect(cols[7]!.dataType).toBe('date')
  })

  it('detects nullable vs NOT NULL', () => {
    const ddl = `CREATE TABLE test (
      a INT NOT NULL,
      b INT,
      c INT NOT NULL
    );`
    const cols = introspectSchemaFromDdl(ddl).tables[0]!.columns
    expect(cols[0]!.isNullable).toBe(false)
    expect(cols[1]!.isNullable).toBe(true)
    expect(cols[2]!.isNullable).toBe(false)
  })

  it('detects primary key', () => {
    const ddl = `CREATE TABLE test (
      id SERIAL PRIMARY KEY,
      name VARCHAR(50)
    );`
    const cols = introspectSchemaFromDdl(ddl).tables[0]!.columns
    expect(cols[0]!.isPrimaryKey).toBe(true)
    expect(cols[1]!.isPrimaryKey).toBe(false)
  })

  it('detects foreign keys', () => {
    const ddl = `CREATE TABLE orders (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id)
    );`
    const cols = introspectSchemaFromDdl(ddl).tables[0]!.columns
    expect(cols[1]!.foreignKey).toEqual({ table: 'users', column: 'id' })
  })

  it('detects default values', () => {
    const ddl = `CREATE TABLE test (
      id SERIAL,
      created_at TIMESTAMP DEFAULT NOW(),
      active BOOLEAN DEFAULT true
    );`
    const cols = introspectSchemaFromDdl(ddl).tables[0]!.columns
    expect(cols[1]!.defaultValue).toBe('NOW()')
    expect(cols[2]!.defaultValue).toBe('true')
  })

  it('handles schema-qualified table names', () => {
    const ddl = `CREATE TABLE public.users (
      id SERIAL PRIMARY KEY,
      email VARCHAR(255)
    );`
    const schema = introspectSchemaFromDdl(ddl)
    expect(schema.tables[0]!.schema).toBe('public')
    expect(schema.tables[0]!.tableName).toBe('users')
  })

  it('handles IF NOT EXISTS', () => {
    const ddl = `CREATE TABLE IF NOT EXISTS users (id SERIAL);`
    const schema = introspectSchemaFromDdl(ddl)
    expect(schema.tables).toHaveLength(1)
    expect(schema.tables[0]!.tableName).toBe('users')
  })

  it('handles multiple tables', () => {
    const ddl = `CREATE TABLE users (id SERIAL);
                 CREATE TABLE orders (id SERIAL);`
    const schema = introspectSchemaFromDdl(ddl)
    expect(schema.tables).toHaveLength(2)
  })

  it('skips constraints and index statements', () => {
    const ddl = `CREATE TABLE users (
      id SERIAL PRIMARY KEY,
      email VARCHAR(255) NOT NULL,
      CONSTRAINT unique_email UNIQUE (email)
    );`
    const cols = introspectSchemaFromDdl(ddl).tables[0]!.columns
    expect(cols).toHaveLength(2)
    expect(cols[0]!.columnName).toBe('id')
    expect(cols[1]!.columnName).toBe('email')
  })

  it('returns empty for empty input', () => {
    const schema = introspectSchemaFromDdl('')
    expect(schema.tables).toHaveLength(0)
  })

  it('returns empty for malformed input', () => {
    const schema = introspectSchemaFromDdl('this is not SQL')
    expect(schema.tables).toHaveLength(0)
  })

  it('does not collapse timestamp types into a date', () => {
    // TIMESTAMPTZ contains TIMESTAMP, and TIMESTAMP contains DATE. A timestamp
    // is not a date: the date-iso catalog type matches only data_type = 'date',
    // so reporting 'date' here would attach a date-only validation regex to a
    // timestamp column.
    const ddl = `CREATE TABLE events (
      id SERIAL PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMP,
      deleted_at TIMESTAMP WITH TIME ZONE,
      starts_at TIME,
      born_on DATE,
      day DATE
    );`
    const byName = Object.fromEntries(
      introspectSchemaFromDdl(ddl).tables[0]!.columns.map(c => [c.columnName, c.dataType])
    )
    expect(byName.created_at).toBe('TIMESTAMPTZ')
    expect(byName.updated_at).toBe('TIMESTAMP')
    expect(byName.deleted_at).toBe('TIMESTAMP')
    expect(byName.starts_at).toBe('TIME')
    // Real dates still normalise.
    expect(byName.born_on).toBe('date')
    expect(byName.day).toBe('date')
  })

  it('does not let a timestamp type match the date catalog type', () => {
    // Guards the actual downstream consequence: date-iso matches on
    // data_type = 'date', so a timestamp reported as 'date' would be given a
    // date-only validation regex.
    const ddl = `CREATE TABLE events (
      id SERIAL PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );`
    const createdAt = introspectSchemaFromDdl(ddl).tables[0]!.columns[1]!
    expect(createdAt.dataType).not.toBe('date')
  })

  it('keeps integer, boolean and uuid distinct from timestamp types', () => {
    const ddl = `CREATE TABLE t (
      a INTEGER,
      b SERIAL,
      c BOOLEAN,
      d UUID,
      e TIMESTAMPTZ
    );`
    const types = introspectSchemaFromDdl(ddl).tables[0]!.columns.map(c => c.dataType)
    expect(types).toEqual(['integer', 'integer', 'boolean', 'uuid', 'TIMESTAMPTZ'])
  })

  it('normalises every integer spelling, including BIGSERIAL', () => {
    // SERIAL is mid-word in BIGSERIAL, so a bare \bSERIAL\b test would miss it
    // and fall through to the raw type.
    const ddl = `CREATE TABLE t (
      a INT,
      b INTEGER,
      c SMALLINT,
      d BIGINT,
      e SERIAL,
      f BIGSERIAL,
      g SMALLSERIAL,
      h SERIAL8
    );`
    const types = introspectSchemaFromDdl(ddl).tables[0]!.columns.map(c => c.dataType)
    expect(types).toEqual(Array(8).fill('integer'))
  })

  it('does not treat CITEXT as text', () => {
    // TEXT is mid-word in CITEXT, and a case-insensitive text type is not a
    // plain text type, so it must not pick up the `text` catalog type.
    const ddl = `CREATE TABLE t (
      a CITEXT NOT NULL,
      b TEXT,
      c VARCHAR(50)
    );`
    const types = introspectSchemaFromDdl(ddl).tables[0]!.columns.map(c => c.dataType)
    expect(types).toEqual(['CITEXT', 'text', 'varchar'])
  })

  it('parses a table whose final statement has no trailing semicolon', () => {
    const ddl = `CREATE TABLE a (id SERIAL PRIMARY KEY, name VARCHAR(50))`
    const schema = introspectSchemaFromDdl(ddl)
    expect(schema.tables).toHaveLength(1)
    expect(schema.tables[0]!.columns).toHaveLength(2)
  })

  it('parses quoted and mixed-case identifiers', () => {
    const ddl = `CREATE TABLE "User" (
      "user data" VARCHAR(255) NOT NULL,
      id SERIAL PRIMARY KEY
    );`
    const schema = introspectSchemaFromDdl(ddl)
    expect(schema.tables[0]!.tableName).toBe('user')
    expect(schema.tables[0]!.columns[0]!.columnName).toBe('user data')
  })

  it('parses a schema-qualified quoted table name', () => {
    const ddl = `CREATE TABLE "app"."User" (id SERIAL PRIMARY KEY);`
    const schema = introspectSchemaFromDdl(ddl)
    expect(schema.tables[0]!.schema).toBe('app')
    expect(schema.tables[0]!.tableName).toBe('user')
  })

  it('does not truncate a column block at a paren inside a type', () => {
    // VARCHAR(255) and DECIMAL(10, 2) contain ')' — a non-greedy regex stops there.
    const ddl = `CREATE TABLE t (
      a VARCHAR(255) NOT NULL,
      b DECIMAL(10, 2),
      c TIMESTAMP DEFAULT NOW()
    );`
    const cols = introspectSchemaFromDdl(ddl).tables[0]!.columns
    expect(cols).toHaveLength(3)
    expect(cols.map(c => c.columnName)).toEqual(['a', 'b', 'c'])
  })

  it('keeps a full function call as the default value', () => {
    const ddl = `CREATE TABLE t (
      id SERIAL,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );`
    const cols = introspectSchemaFromDdl(ddl).tables[0]!.columns
    expect(cols[1]!.defaultValue).toBe('NOW()')
    expect(cols[2]!.defaultValue).toBe('CURRENT_TIMESTAMP')
  })

  it('keeps a paren inside a string default intact', () => {
    const ddl = `CREATE TABLE t (
      id SERIAL,
      label VARCHAR(50) DEFAULT 'a(b)c',
      other INT NOT NULL
    );`
    const cols = introspectSchemaFromDdl(ddl).tables[0]!.columns
    expect(cols).toHaveLength(3)
    expect(cols[1]!.defaultValue).toBe("'a(b)c'")
    expect(cols[2]!.columnName).toBe('other')
  })

  it('parses a table followed by a trailing comment', () => {
    const ddl = `CREATE TABLE t (id SERIAL PRIMARY KEY, name TEXT)
-- trailing comment`
    const schema = introspectSchemaFromDdl(ddl)
    expect(schema.tables).toHaveLength(1)
    expect(schema.tables[0]!.columns).toHaveLength(2)
  })

  it('parses multiple tables each with parenthesised types', () => {
    const ddl = `CREATE TABLE a (id SERIAL PRIMARY KEY, name VARCHAR(10));
                 CREATE TABLE b (id SERIAL PRIMARY KEY, total DECIMAL(10, 2));`
    const schema = introspectSchemaFromDdl(ddl)
    expect(schema.tables).toHaveLength(2)
    expect(schema.tables[1]!.columns).toHaveLength(2)
  })
})

describe('introspectSchemaFromDdl: indexes are additive and optional', () => {
  it('returns an empty list when the schema declares no index', () => {
    const schema = introspectSchemaFromDdl('CREATE TABLE t (id INTEGER);')
    expect(schema.indexes).toEqual([])
  })

  it('parses plain and unique indexes with their columns in order', () => {
    const ddl = `CREATE TABLE documents (
      id INTEGER PRIMARY KEY,
      title TEXT,
      author TEXT
    );
    CREATE INDEX ix_documents_title ON documents (title);
    CREATE UNIQUE INDEX ux_documents_title_author ON documents (title, author);`
    expect(introspectSchemaFromDdl(ddl).indexes).toEqual([
      { name: 'ix_documents_title', table: 'documents', columns: ['title'], unique: false, kind: 'btree' },
      {
        name: 'ux_documents_title_author',
        table: 'documents',
        columns: ['title', 'author'],
        unique: true,
        kind: 'btree',
      },
    ])
  })

  it('classifies a partial index from its WHERE clause', () => {
    const ddl = `CREATE TABLE documents (id INTEGER, published_at TEXT);
      CREATE INDEX ix_documents_live ON documents (published_at) WHERE published_at IS NOT NULL;`
    expect(introspectSchemaFromDdl(ddl).indexes?.[0]).toMatchObject({
      name: 'ix_documents_live',
      columns: ['published_at'],
      kind: 'partial',
    })
  })

  it('keeps an expression verbatim and classifies it as expression', () => {
    const ddl = `CREATE TABLE documents (id INTEGER, title TEXT);
      CREATE UNIQUE INDEX ux_documents_lower_title ON documents (lower(title));`
    expect(introspectSchemaFromDdl(ddl).indexes?.[0]).toMatchObject({
      name: 'ux_documents_lower_title',
      columns: ['lower(title)'],
      unique: true,
      kind: 'expression',
    })
  })

  it('reads an FTS virtual table as a full-text index over its content table', () => {
    const ddl = `CREATE TABLE documents (id INTEGER, title TEXT, author TEXT, body TEXT);
      CREATE VIRTUAL TABLE documents_fts USING fts5(
        title, author, body,
        content='documents', content_rowid='rowid', tokenize='unicode61'
      );`
    expect(introspectSchemaFromDdl(ddl).indexes).toEqual([
      {
        name: 'documents_fts',
        table: 'documents',
        columns: ['title', 'author', 'body'],
        unique: false,
        kind: 'fts',
      },
    ])
  })

  it('keeps declaration order across ordinary and full-text indexes', () => {
    const ddl = `CREATE TABLE documents (id INTEGER, title TEXT, body TEXT);
      CREATE VIRTUAL TABLE documents_fts USING fts5(title, body, content='documents');
      CREATE INDEX ix_documents_title ON documents (title);`
    expect(introspectSchemaFromDdl(ddl).indexes?.map(i => i.name)).toEqual([
      'documents_fts',
      'ix_documents_title',
    ])
  })

  it('reads the CREATE INDEX shape pg_get_indexdef returns', () => {
    const ddl = `CREATE UNIQUE INDEX public.ux_documents_title
      ON public.documents USING btree (title)`
    expect(introspectSchemaFromDdl(ddl).indexes).toEqual([
      { name: 'ux_documents_title', table: 'documents', columns: ['title'], unique: true, kind: 'btree' },
    ])
  })

  it('leaves an unclassified index method without a kind', () => {
    const ddl = `CREATE TABLE documents (id INTEGER, body TEXT);
      CREATE INDEX ix_documents_body ON documents USING gin (body);`
    const index = introspectSchemaFromDdl(ddl).indexes?.[0]
    expect(index).toMatchObject({ name: 'ix_documents_body', columns: ['body'] })
    expect(index && 'kind' in index).toBe(false)
  })

  it('strips ordering and collation details from a bare column', () => {
    const ddl = `CREATE TABLE documents (id INTEGER, title TEXT);
      CREATE INDEX ix_documents_title ON documents (title COLLATE NOCASE DESC);`
    expect(introspectSchemaFromDdl(ddl).indexes?.[0]?.columns).toEqual(['title'])
  })

  it('does not read index statements inside comments', () => {
    const ddl = `CREATE TABLE documents (id INTEGER, title TEXT);
      -- CREATE INDEX ix_ghost ON documents (title);
      /* CREATE UNIQUE INDEX ux_ghost ON documents (title); */`
    expect(introspectSchemaFromDdl(ddl).indexes).toEqual([])
  })
})

describe('introspectSchema argument validation', () => {
  it('rejects an empty connection string', async () => {
    await expect(introspectSchema('')).rejects.toThrow(TypeError)
  })

  it('rejects an empty schema list rather than introspecting everything', async () => {
    await expect(introspectSchema('postgres://x', [])).rejects.toThrow(TypeError)
  })

  it('surfaces an actionable error when the database is unreachable', async () => {
    // Port 1 is reserved and refuses connections.
    await expect(introspectSchema('postgres://127.0.0.1:1/none', ['public'])).rejects.toThrow(
      /Could not connect to PostgreSQL/
    )
  })

  it('does not silently swallow a failure', async () => {
    await expect(introspectSchema('postgres://127.0.0.1:1/none', ['public'])).rejects.toThrow()
  })

  it('uses an injected client and returns mapped tables', async () => {
    const calls: string[] = []
    const sentValues: unknown[] = []
    const fake = {
      async query(sql: string, values?: unknown[]): Promise<{ rows: unknown[] }> {
        calls.push(sql)
        sentValues.push(values)
        if (sql.includes('information_schema.tables')) {
          return { rows: [{ table_schema: 'public', table_name: 'users' }] }
        }
        // The constraint query also reads information_schema.columns, so it must
        // be matched first.
        if (sql.includes('table_constraints')) {
          return {
            rows: [
              {
                table_schema: 'public',
                table_name: 'users',
                column_name: 'id',
                primary_key: true,
                foreign_table: null,
                foreign_column: null,
              },
            ],
          }
        }
        if (sql.includes('information_schema.columns')) {
          return {
            rows: [
              {
                table_schema: 'public',
                table_name: 'users',
                column_name: 'id',
                data_type: 'integer',
                is_nullable: 'NO',
                character_maximum_length: null,
                default_value: null,
                ordinal_position: 1,
              },
              {
                table_schema: 'public',
                table_name: 'users',
                column_name: 'email',
                data_type: 'character varying',
                is_nullable: 'YES',
                character_maximum_length: 255,
                default_value: null,
                ordinal_position: 2,
              },
            ],
          }
        }
        if (sql.includes('pg_index')) {
          return {
            rows: [
              {
                table_schema: 'public',
                table_name: 'users',
                index_def: 'CREATE UNIQUE INDEX users_email_key ON public.users USING btree (email)',
              },
            ],
          }
        }
        return { rows: [{ table_schema: 'public', table_name: 'users', column_name: 'id', primary_key: true, foreign_table: null, foreign_column: null }] }
      },
    }
    const result = await introspectSchema('postgres://unused', ['public'], fake)
    expect(result.tables).toHaveLength(1)
    expect(result.tables[0]!.tableName).toBe('users')
    expect(result.tables[0]!.columns).toHaveLength(2)
    const id = result.tables[0]!.columns[0]!
    expect(id.columnName).toBe('id')
    expect(id.isNullable).toBe(false)
    expect(id.isPrimaryKey).toBe(true)
    const email = result.tables[0]!.columns[1]!
    expect(email.maxLength).toBe(255)
    expect(result.indexes).toEqual([
      {
        name: 'users_email_key',
        table: 'users',
        columns: ['email'],
        unique: true,
        kind: 'btree',
      },
    ])
    // The schema filter must be passed through as a bound parameter rather than
    // interpolated into the SQL. Every catalog query must carry it.
    const selectQueries = calls.filter(c => c.trimStart().toUpperCase().startsWith('SELECT'))
    expect(selectQueries.length).toBe(4)
    for (const sql of selectQueries) {
      expect(sql, 'schema filter missing').toContain('ANY($1::text[])')
    }
    // Every query must bind the requested schemas as $1.
    expect(sentValues).toHaveLength(4)
    for (const v of sentValues) {
      expect(v).toEqual([['public']])
    }
  })

  it('does not close a client it did not create', async () => {
    let closed = false
    const fake = {
      async query(): Promise<{ rows: unknown[] }> {
        return { rows: [] }
      },
      async end() {
        closed = true
      },
    }
    await introspectSchema('postgres://unused', ['public'], fake)
    expect(closed).toBe(false)
  })
})
describe('introspectSchemaFromDdl: comments are documentation, not schema', () => {
  it('ignores line comments inside a table body', () => {
    const ddl = `CREATE TABLE contracts (
      id BIGINT PRIMARY KEY,
      -- the schedule (anchored on the effective date, in days)
      effective_on DATE NOT NULL,
      paid_at TIMESTAMPTZ -- trailing note
    );`
    const schema = introspectSchemaFromDdl(ddl)
    const names = schema.tables[0]!.columns.map((c) => c.columnName)
    expect(names).toEqual(['id', 'effective_on', 'paid_at'])
  })

  it('ignores block comments and commented-out statements', () => {
    const ddl = `/* the whole file is commented in places
       CREATE TABLE ghost (nope INTEGER); */
    CREATE TABLE live (
      id INTEGER,
      /* inline */ email VARCHAR(255) NOT NULL
    );`
    const schema = introspectSchemaFromDdl(ddl)
    expect(schema.tables.map((t) => t.tableName)).toEqual(['live'])
    expect(schema.tables[0]!.columns.map((c) => c.columnName)).toEqual(['id', 'email'])
  })

  it('keeps comment markers that live inside a string literal', () => {
    const ddl = `CREATE TABLE notes (id INTEGER, body TEXT DEFAULT 'a -- not a comment');`
    const schema = introspectSchemaFromDdl(ddl)
    expect(schema.tables[0]!.columns).toHaveLength(2)
    expect(schema.tables[0]!.columns[1]!.defaultValue).toBe("'a -- not a comment'")
  })
})

describe('introspectSchemaFromDdl: COMMENT ON supplies the UI words', () => {
  const ddl = `CREATE TABLE contracts (
      mvr NUMERIC(12,2) NOT NULL,
      ssn VARCHAR(11),
      note TEXT
    );
    COMMENT ON COLUMN contracts.mvr IS 'MVR';
    COMMENT ON COLUMN contracts.ssn IS 'SSN / Tax ID
    Social Security Number or Tax ID (XX-XXXXXXX).';`

  it('attaches a column comment to the column', () => {
    const schema = introspectSchemaFromDdl(ddl)
    const mvr = schema.tables[0]!.columns.find((c) => c.columnName === 'mvr')!
    expect(mvr.comment).toBe('MVR')
  })

  it('keeps a multi-line comment intact for label + help', () => {
    const schema = introspectSchemaFromDdl(ddl)
    const ssn = schema.tables[0]!.columns.find((c) => c.columnName === 'ssn')!
    expect(ssn.comment).toContain('SSN / Tax ID')
    expect(ssn.comment).toContain('XX-XXXXXXX')
  })

  it('leaves uncommented columns alone', () => {
    const schema = introspectSchemaFromDdl(ddl)
    const note = schema.tables[0]!.columns.find((c) => c.columnName === 'note')!
    expect(note.comment ?? null).toBeNull()
  })
})

describe('introspectSchemaFromDdl: CHECK … IN becomes an enumeration', () => {
  it('reads the values in declaration order', () => {
    const ddl = `CREATE TABLE contracts (
      loan_type VARCHAR(10) NOT NULL DEFAULT 'commercial'
                CHECK (loan_type IN ('commercial', 'personal')),
      plan VARCHAR(10 CHECK (plan = 'x'))
    );`
    const schema = introspectSchemaFromDdl(ddl)
    const loanType = schema.tables[0]!.columns.find((c) => c.columnName === 'loan_type')!
    expect(loanType.enumValues).toEqual(['commercial', 'personal'])
    const plan = schema.tables[0]!.columns.find((c) => c.columnName === 'plan')!
    expect(plan.enumValues ?? null).toBeNull()
  })
})

describe('introspectSchemaFromDdl: constraint keywords are whole words', () => {
  it('keeps columns whose names start with a constraint keyword', () => {
    // `checking_name` is a plausible column in a payments schema; a prefix
    // match on CHECK silently dropped it (and two of its neighbours).
    const ddl = `CREATE TABLE payment (
      id BIGINT PRIMARY KEY,
      checking_name VARCHAR(120) NOT NULL,
      checking_last4 CHAR(4) NOT NULL,
      checking_route CHAR(9) NOT NULL,
      unique_code VARCHAR(8),
      constraint_note TEXT,
      CHECK (id > 0)
    );`
    const schema = introspectSchemaFromDdl(ddl)
    expect(schema.tables[0]!.columns.map((c) => c.columnName)).toEqual([
      'id', 'checking_name', 'checking_last4', 'checking_route', 'unique_code', 'constraint_note',
    ])
  })
})

describe('introspectSchemaFromDdl: comments can group columns', () => {
  it('reads a group line and leaves the rest as the comment', () => {
    const ddl = `CREATE TABLE contracts (
      pure_premium NUMERIC(12,2),
      customer_name VARCHAR(60)
    );
    COMMENT ON COLUMN contracts.pure_premium IS 'Pure premium
group: Fees & premium';
    COMMENT ON COLUMN contracts.customer_name IS 'Customer name';`

    const schema = introspectSchemaFromDdl(ddl)
    const premium = schema.tables[0]!.columns.find((c) => c.columnName === 'pure_premium')!
    const customer = schema.tables[0]!.columns.find((c) => c.columnName === 'customer_name')!

    expect(premium.group).toBe('Fees & premium')
    expect(premium.comment).toContain('Pure premium')
    expect(customer.group ?? null).toBeNull()
  })
})
