export interface ColumnInfo {
  columnName: string
  dataType: string
  isNullable: boolean
  maxLength: number | null
  defaultValue: string | null
  isPrimaryKey: boolean
  foreignKey: { table: string; column: string } | null
  /** `COMMENT ON COLUMN …` text, when the DDL declares one. */
  comment?: string | null
  /** Group the column belongs to, from a `group: …` line in its comment. */
  group?: string | null
  /** Values from a `CHECK (column IN (…))` constraint, in declaration order. */
  enumValues?: string[] | null
  /**
   * Optional explicit catalog type selection. Takes precedence over the
   * catalog's name/data-type matching; unknown IDs fail closed at generation.
   */
  catalogType?: string
}

export interface TableInfo {
  tableName: string
  schema: string
  columns: ColumnInfo[]
}

/**
 * The shape of an index, when its declaration makes it classifiable.
 *
 * `btree` is the ordinary ordered index; `partial` carries a `WHERE` predicate;
 * `expression` indexes a computed value rather than a bare column; `fts` is a
 * full-text index or virtual table. An absent `kind` means the declaration used
 * a method this module does not classify (for example Postgres `GIN` or
 * `hash`) — an explicit absence is more honest than a wrong label.
 */
export type IndexKind = 'btree' | 'partial' | 'expression' | 'fts'

export interface IndexInfo {
  /** Index name, unquoted and without a schema qualifier. */
  name: string
  /**
   * Table the index belongs to, unquoted. For an FTS virtual table this is its
   * declared content table when there is one, otherwise the virtual table.
   */
  table: string
  /** Indexed columns or expressions, in declaration order. */
  columns: string[]
  /** True when the declaration carries `UNIQUE`. */
  unique?: boolean
  /** Index shape, when the declaration makes it classifiable. */
  kind?: IndexKind
}

export interface SchemaInfo {
  tables: TableInfo[]
  /**
   * Indexes declared by the schema, in declaration order. Additive and
   * optional: a caller-built `SchemaInfo`, or one produced before this field
   * existed, remains valid.
   */
  indexes?: IndexInfo[]
}

/** Minimal shape of the `pg` query result this module needs. */
interface QueryResultLike {
  rows: unknown[]
}

/**
 * Accepts any object exposing `query`, so both `pg`'s `Client` and a plain test
 * double satisfy it. Row shapes are asserted at the mapping site instead of via
 * a generic, which `pg`'s overloaded `query` signature cannot express cleanly.
 */
interface Queryable {
  query(sql: string, values?: unknown[]): Promise<QueryResultLike>
  end?(): Promise<void>
}

/** Cast a driver row set for mapping; the SQL determines the row shape. */
function rows<TRow>(result: QueryResultLike): TRow[] {
  return result.rows as TRow[]
}

export class PostgresConnectionError extends Error {
  constructor(cause?: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause)
    super(`Could not connect to PostgreSQL: ${reason}. Check the connection string, or use introspectSchemaFromDdl() to introspect from a DDL string without a live connection.`, {
      cause,
    })
    this.name = 'PostgresConnectionError'
  }
}

/**
 * Introspect a live PostgreSQL database.
 *
 * Loads the `pg` driver lazily so it stays an optional dependency. `schemas`
 * is honoured rather than ignored: the catalog query is restricted to it, and
 * an empty list is rejected instead of silently introspecting everything.
 */
export async function introspectSchema(
  connectionString: string,
  schemas: string[] = ['public'],
  client?: Queryable
): Promise<SchemaInfo> {
  if (typeof connectionString !== 'string' || connectionString.trim() === '') {
    throw new TypeError('introspectSchema requires a non-empty connectionString')
  }
  if (!Array.isArray(schemas) || schemas.length === 0) {
    throw new TypeError('introspectSchema requires at least one schema name')
  }

  let queryable = client
  let shouldClose = false

  if (!queryable) {
    // `pg` is a regular dependency, so it is imported normally. The driver is
    // still loaded lazily (inside the function) to keep DDL-only usage from
    // paying for it at import time.
    const { Client } = await import('pg')
    const created = new Client({ connectionString })
    try {
      await created.connect()
    } catch (err) {
      // Close the half-open socket before surfacing the failure.
      await created.end().catch(() => undefined)
      throw new PostgresConnectionError(err)
    }
    queryable = created as unknown as Queryable
    shouldClose = true
  }

  try {
    const tableResult = await queryable.query(
      `SELECT table_schema, table_name
         FROM information_schema.tables
        WHERE table_type = 'BASE TABLE'
          AND table_schema = ANY($1::text[])
        ORDER BY table_schema, table_name`,
      [schemas]
    )

    const columnResult = await queryable.query(
      `SELECT table_schema, table_name, column_name, data_type, is_nullable,
              character_maximum_length, column_default AS default_value, ordinal_position
         FROM information_schema.columns
        WHERE table_schema = ANY($1::text[])
        ORDER BY table_schema, table_name, ordinal_position`,
      [schemas]
    )

    const constraintResult = await queryable.query(
      `SELECT c.table_schema,
              c.table_name,
              c.column_name,
              (tc.constraint_type = 'PRIMARY KEY') AS primary_key,
              fcu.table_name AS foreign_table,
              fcu.column_name  AS foreign_column
         FROM information_schema.columns c
         LEFT JOIN information_schema.table_constraints tc
                ON tc.table_schema = c.table_schema
               AND tc.table_name  = c.table_name
               AND tc.constraint_type IN ('PRIMARY KEY', 'FOREIGN KEY')
         LEFT JOIN information_schema.key_column_usage kcu
                ON kcu.constraint_schema = tc.constraint_schema
               AND kcu.constraint_name   = tc.constraint_name
         LEFT JOIN information_schema.constraint_column_usage ccu
                ON ccu.constraint_schema = tc.constraint_schema
               AND ccu.constraint_name   = tc.constraint_name
         LEFT JOIN information_schema.referential_constraints rc
                ON rc.constraint_schema = tc.constraint_schema
               AND rc.constraint_name   = tc.constraint_name
         LEFT JOIN information_schema.key_column_usage fcu
                ON fcu.constraint_schema = rc.unique_constraint_schema
               AND fcu.constraint_name   = rc.unique_constraint_name
        WHERE c.table_schema = ANY($1::text[])`,
      [schemas]
    )

    // `pg_get_indexdef` returns a complete CREATE INDEX statement, which the
    // same parser used for DDL files can read. That keeps one interpretation of
    // index shape instead of two that can drift.
    const indexResult = await queryable.query(
      `SELECT n.nspname AS table_schema,
              t.relname AS table_name,
              pg_get_indexdef(ix.indexrelid) AS index_def
         FROM pg_index ix
         JOIN pg_class i ON i.oid = ix.indexrelid
         JOIN pg_class t ON t.oid = ix.indrelid
         JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = ANY($1::text[])
        ORDER BY n.nspname, t.relname, i.relname`,
      [schemas]
    )

    const keyOf = (s: string, t: string) => `${s}.${t}`

    const constraints = new Map<
      string,
      { primaryKey: boolean; foreignKey: { table: string; column: string } | null }
    >()
    for (const row of rows<{
      table_schema: string
      table_name: string
      column_name: string
      primary_key: boolean
      foreign_table: string | null
      foreign_column: string | null
    }>(constraintResult)) {
      const key = keyOf(row.table_schema, row.table_name)
      const existing = constraints.get(key) ?? { primaryKey: false, foreignKey: null }
      if (row.primary_key) existing.primaryKey = true
      if (row.foreign_table && row.foreign_column) {
        existing.foreignKey = { table: row.foreign_table, column: row.foreign_column }
      }
      constraints.set(key, existing)
    }

    const columnsByTable = new Map<string, ColumnInfo[]>()
    for (const row of rows<{
      table_schema: string
      table_name: string
      column_name: string
      data_type: string
      is_nullable: string
      character_maximum_length: number | null
      default_value: string | null
      ordinal_position: number
    }>(columnResult)) {
      const key = keyOf(row.table_schema, row.table_name)
      const meta = constraints.get(key)
      const list = columnsByTable.get(key) ?? []
      list.push({
        columnName: row.column_name,
        dataType: row.data_type,
        isNullable: row.is_nullable === 'YES',
        maxLength: row.character_maximum_length ?? null,
        defaultValue: row.default_value ?? null,
        isPrimaryKey: meta?.primaryKey ?? false,
        foreignKey: meta?.foreignKey ?? null,
      })
      columnsByTable.set(key, list)
    }

    const tables: TableInfo[] = rows<{ table_schema: string; table_name: string }>(tableResult).map(row => ({
      tableName: row.table_name,
      schema: row.table_schema,
      columns: columnsByTable.get(keyOf(row.table_schema, row.table_name)) ?? [],
    }))

    const indexes: IndexInfo[] = []
    for (const row of rows<{
      table_schema: string
      table_name: string
      index_def: string
    }>(indexResult)) {
      for (const index of parseSchemaIndexes(row.index_def)) {
        // The catalog row is authoritative for the table name; the definition
        // is authoritative for its columns, uniqueness and shape.
        indexes.push({ ...index, table: row.table_name.toLowerCase() })
      }
    }

    return { tables, indexes }
  } finally {
    // Only close a connection this call opened; an injected client stays the
    // caller's responsibility.
    if (shouldClose) await queryable.end?.()
  }
}

const IDENT = '"(?:[^"]|"")*"|[A-Za-z_][A-Za-z0-9_$]*'
const QUALIFIED = `(?:${IDENT}\\s*\\.\\s*)?(?:${IDENT})`

/** Strip surrounding double quotes and unescape doubled quotes. */
function unquoteIdent(ident: string): string {
  const v = ident.trim()
  if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
    return v.slice(1, -1).replace(/""/g, '"')
  }
  return v
}

// A schema qualifier is captured as its own group. `QUALIFIED` cannot be used
// for the head because the table name must remain group 2; note the qualifier
// group allows whitespace around the dot but the table name may not absorb it.
const TABLE_HEAD_RE = new RegExp(
  `CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${IDENT})\\s*\\.\\s*(${IDENT})`,
  'gi'
)
const UNQUALIFIED_TABLE_RE = new RegExp(
  `CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${IDENT})`,
  'gi'
)

/** Locate the `(` that opens a table's column block. */
function findOpenParen(ddl: string, from: number): number {
  for (let i = from; i < ddl.length; i++) {
    if (ddl[i] === '(') return i
  }
  return -1
}

/**
 * Remove SQL comments (`-- …` and `/* … *\/`) while leaving string literals and
 * quoted identifiers untouched.
 *
 * A DDL file is documentation as much as schema, so comments sit next to the
 * columns they explain. Without this pass a comment line is read as a column
 * definition — and one containing a parenthesis swallows the column that
 * follows it, because the block scanner balances parens.
 */
function stripSqlComments(ddl: string): string {
  let out = ''
  let i = 0
  while (i < ddl.length) {
    const ch = ddl[i]!

    if (ch === "'" || ch === '"') {
      const quote = ch
      out += ch
      i++
      while (i < ddl.length) {
        out += ddl[i]!
        if (ddl[i] === quote) {
          if (ddl[i + 1] === quote) {
            out += ddl[i + 1]!
            i += 2
            continue
          }
          i++
          break
        }
        i++
      }
      continue
    }

    if (ch === '-' && ddl[i + 1] === '-') {
      while (i < ddl.length && ddl[i] !== '\n') i++
      continue
    }

    if (ch === '/' && ddl[i + 1] === '*') {
      i += 2
      // Keep newlines so line structure survives; drop everything else.
      while (i < ddl.length && !(ddl[i] === '*' && ddl[i + 1] === '/')) {
        if (ddl[i] === '\n') out += '\n'
        i++
      }
      i += 2
      continue
    }

    out += ch
    i++
  }
  return out
}

/** Parse the values of a `CHECK (column IN (…))` constraint, if present. */function parseEnumValues(rest: string): string[] | null {
  const match = /CHECK\s*\(\s*(?:"(?:[^"]|"")*"|[A-Za-z_][\w$]*)\s+IN\s*\(([^)]*)\)\s*\)/i.exec(rest)
  if (!match) return null
  const values = match[1]!
    .split(',')
    .map((part) => part.trim())
    .map((part) => (/^'(?:[^']|'')*'$/.test(part) ? part.slice(1, -1).replace(/''/g, "'") : part))
    .filter((part) => part !== '')
  return values.length > 0 ? values : null
}

/**
 * Attach `COMMENT ON COLUMN table.column IS '…'` text to the parsed columns.
 *
 * A comment is where a DDL keeps the words a person reads: the label and its
 * help. Convention for UI use — the **first line is the label**, anything after
 * it is help text.
 */
function attachColumnComments(ddl: string, tables: TableInfo[]): void {
  const byTable = new Map(tables.map((t) => [t.tableName, t]))
  const qualified = new RegExp(
    `COMMENT\\s+ON\\s+COLUMN\\s+(${IDENT})\\s*\\.\\s*(${IDENT})\\s*\\.\\s*(${IDENT})\\s+IS\\s+('(?:[^']|'')*')`,
    'gi',
  )
  const plain = new RegExp(
    `COMMENT\\s+ON\\s+COLUMN\\s+(${IDENT})\\s*\\.\\s*(${IDENT})\\s+IS\\s+('(?:[^']|'')*')`,
    'gi',
  )
  const unquoteLiteral = (literal: string) => literal.slice(1, -1).replace(/''/g, "'")

  const apply = (tableName: string, columnName: string, literal: string) => {
    const table = byTable.get(tableName.toLowerCase())
    if (!table) return
    const column = table.columns.find((c) => c.columnName.toLowerCase() === columnName.toLowerCase())
    if (!column) return
    const text = unquoteLiteral(literal)
    column.comment = text
    // A `group: Fees & premium` line groups columns into sections without
    // inventing a second metadata channel: the comment already carries the
    // label and help.
    const group = /^\s*group\s*:\s*(.+)$/im.exec(text)
    column.group = group ? group[1]!.trim() : null
  }

  // Qualified statements (`schema.table.column`) first; the plain pattern would
  // otherwise read `table` as the schema and `column` as the table.
  for (const match of ddl.matchAll(qualified)) {
    apply(unquoteIdent(match[2]!), unquoteIdent(match[3]!), match[4]!)
  }
  for (const match of ddl.matchAll(plain)) {
    apply(unquoteIdent(match[1]!), unquoteIdent(match[2]!), match[3]!)
  }
}

/**
 * Read a balanced parenthesised block starting at `start` (which must index the
 * opening paren), skipping over string and quoted-identifier literals.
 *
 * A non-greedy `\(([\s\S]*?)\)` cannot be used here: it stops at the first
 * `)`, which is usually inside `VARCHAR(255)` or `DEFAULT NOW()`, truncating
 * every multi-column table.
 */
function readBalancedBlock(ddl: string, start: number): { body: string; end: number } | null {
  if (ddl[start] !== '(') return null
  let depth = 0
  let i = start
  while (i < ddl.length) {
    const ch = ddl[i]!
    if (ch === "'" || ch === '"') {
      const quote = ch
      i++
      while (i < ddl.length) {
        if (ddl[i] === quote) {
          if (ddl[i + 1] === quote) {
            i += 2
            continue
          }
          break
        }
        i++
      }
      i++
      continue
    }
    if (ch === '(') depth++
    else if (ch === ')') {
      depth--
      if (depth === 0) return { body: ddl.slice(start + 1, i), end: i + 1 }
    }
    i++
  }
  return null
}

/**
 * Split a column block on top-level commas, so `DECIMAL(10, 2)` stays intact.
 *
 * Quoted-identifier literals are skipped. A double quote is only an identifier
 * delimiter at the start of a token: inside `VARCHAR(255) DEFAULT 'a"b(c)'` the
 * quote belongs to a string literal and must not open a quoted identifier, or
 * the following comma would be misread as a column separator.
 */
function splitTopLevel(body: string): string[] {
  const out: string[] = []
  let depth = 0
  let current = ''
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!
    if (ch === "'") {
      current += ch
      i++
      while (i < body.length) {
        current += body[i]!
        if (body[i] === "'") {
          if (body[i + 1] === "'") {
            current += body[i + 1]!
            i++
          } else break
        }
        i++
      }
      continue
    }
    if (ch === '"') {
      current += ch
      i++
      while (i < body.length) {
        current += body[i]!
        if (body[i] === '"') {
          if (body[i + 1] === '"') {
            current += body[i + 1]!
            i++
          } else break
        }
        i++
      }
      continue
    }
    if (ch === '(') depth++
    else if (ch === ')') depth--
    else if (ch === ',' && depth === 0) {
      out.push(current)
      current = ''
      continue
    }
    current += ch
  }
  if (current.trim()) out.push(current)
  return out
}

/**
 * Split a column definition into name, type and the remainder.
 *
 * Returns the *raw* name text (quotes intact) so `"user data"` survives
 * whitespace splitting, which would otherwise cut the name at the space.
 */
function splitColumnDef(trimmed: string): { name: string; type: string; rest: string } | null {
  let i = 0
  let name = ''

  if (trimmed.startsWith('"')) {
    i = 1
    while (i < trimmed.length) {
      if (trimmed[i] === '"') {
        if (trimmed[i + 1] === '"') {
          name += '""'
          i += 2
          continue
        }
        i++
        break
      }
      name += trimmed[i]
      i++
    }
  } else {
    while (i < trimmed.length && !/\s/.test(trimmed[i]!)) {
      name += trimmed[i]
      i++
    }
  }

  if (!name) return null
  while (i < trimmed.length && /\s/.test(trimmed[i]!)) i++

  let type = ''
  if (trimmed.startsWith('"', i)) {
    i++
    while (i < trimmed.length) {
      if (trimmed[i] === '"') {
        if (trimmed[i + 1] === '"') {
          type += '""'
          i += 2
          continue
        }
        i++
        break
      }
      type += trimmed[i]
      i++
    }
  } else {
    while (i < trimmed.length && !/\s/.test(trimmed[i]!)) {
      type += trimmed[i]
      i++
    }
  }

  if (!type) return null
  const rest = trimmed.slice(i).trim()
  return { name, type, rest }
}

interface LocatedIndex {
  /** Offset of the declaration in the DDL, so the result keeps source order. */
  at: number
  index: IndexInfo
}

/** Take the last dot-separated segment of a possibly schema-qualified name. */
function lastIdentifier(qualified: string): string {
  // Split on dots that are outside double quotes, so `"a.b"` stays one name.
  const parts = qualified.trim().split(/\.(?=(?:[^"]*"[^"]*")*[^"]*$)/)
  return unquoteIdent(parts[parts.length - 1] ?? qualified)
}

const BARE_IDENT_RE = new RegExp(`^${IDENT}$`)

/**
 * Read one entry of an index column list.
 *
 * A bare column may carry `ASC`/`DESC`, `NULLS FIRST|LAST` or `COLLATE`; those
 * are ordering details, not the indexed value. Anything else is an expression
 * and is kept verbatim, because reconstructing it would be a guess.
 */
function indexColumn(part: string): { value: string; expression: boolean } {
  const trimmed = part.replace(/\s+/g, ' ').trim()
  const bare = trimmed
    .replace(/\s+NULLS\s+(?:FIRST|LAST)$/i, '')
    .replace(/\s+(?:ASC|DESC)$/i, '')
    .replace(/\s+COLLATE\s+(?:"(?:[^"]|"")*"|[A-Za-z_][A-Za-z0-9_$]*)$/i, '')
    .trim()
  return BARE_IDENT_RE.test(bare)
    ? { value: unquoteIdent(bare), expression: false }
    : { value: trimmed, expression: true }
}

/** The rest of one statement, stopping at its terminator. */
function statementTail(ddl: string, from: number): string {
  const tail = ddl.slice(from)
  const semicolon = tail.indexOf(';')
  return semicolon === -1 ? tail : tail.slice(0, semicolon)
}

const INDEX_RE = new RegExp(
  `CREATE\\s+(UNIQUE\\s+)?INDEX\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${QUALIFIED})\\s+ON\\s+(${QUALIFIED})(?:\\s+USING\\s+(${IDENT}))?`,
  'gi'
)

/** Read `CREATE [UNIQUE] INDEX … ON … [(…)] [WHERE …]` statements. */
function parseIndexesFromDdl(ddl: string): LocatedIndex[] {
  const found: LocatedIndex[] = []
  INDEX_RE.lastIndex = 0
  for (let match = INDEX_RE.exec(ddl); match; match = INDEX_RE.exec(ddl)) {
    const openIdx = findOpenParen(ddl, match.index + match[0].length)
    if (openIdx === -1) break
    const block = readBalancedBlock(ddl, openIdx)
    if (!block) break

    const columns = splitTopLevel(block.body)
      .map(indexColumn)
      .filter((column) => column.value !== '')
    if (columns.length === 0) continue

    // `USING` names a method; absence means the engine's default (btree on
    // both SQLite and PostgreSQL). Other methods are deliberately unclassified.
    const method = match[4] ? unquoteIdent(match[4]).toLowerCase() : null
    const partial = /\bWHERE\b/i.test(statementTail(ddl, block.end))
    const expression = columns.some((column) => column.expression)
    let kind: IndexKind | undefined
    if (method === 'fts5' || method === 'fts') kind = 'fts'
    else if (partial) kind = 'partial'
    else if (expression) kind = 'expression'
    else if (method === null || method === 'btree') kind = 'btree'

    found.push({
      at: match.index,
      index: {
        name: lastIdentifier(match[2]!).toLowerCase(),
        table: lastIdentifier(match[3]!).toLowerCase(),
        columns: columns.map((column) => column.value),
        unique: match[1] !== undefined,
        ...(kind ? { kind } : {}),
      },
    })
  }
  return found
}

const VIRTUAL_TABLE_RE = new RegExp(
  `CREATE\\s+VIRTUAL\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${QUALIFIED})\\s+USING\\s+(${IDENT})`,
  'gi'
)

/**
 * Read `CREATE VIRTUAL TABLE … USING fts5(…)` as a full-text index.
 *
 * The content table is the one the FTS table indexes, so that is the `table`
 * reported; without a `content=` option the virtual table indexes itself.
 * Option assignments (`tokenize=`, `content_rowid=`, …) are not columns.
 */
function parseFtsVirtualTables(ddl: string): LocatedIndex[] {
  const found: LocatedIndex[] = []
  VIRTUAL_TABLE_RE.lastIndex = 0
  for (let match = VIRTUAL_TABLE_RE.exec(ddl); match; match = VIRTUAL_TABLE_RE.exec(ddl)) {
    const module = unquoteIdent(match[2]!).toLowerCase()
    if (module !== 'fts5' && module !== 'fts') continue

    const openIdx = findOpenParen(ddl, match.index + match[0].length)
    if (openIdx === -1) break
    const block = readBalancedBlock(ddl, openIdx)
    if (!block) break

    const columns: string[] = []
    let content: string | null = null
    for (const rawPart of splitTopLevel(block.body)) {
      const part = rawPart.replace(/\s+/g, ' ').trim()
      if (!part) continue
      const option = /^([A-Za-z_][A-Za-z0-9_$]*)\s*=\s*(.*)$/.exec(part)
      if (option) {
        if (option[1]!.toLowerCase() === 'content') {
          // Strip one matching pair of quotes around the table name.
          content = option[2]!.trim().replace(/^(['"])([\s\S]*)\1$/, '$2')
        }
        continue
      }
      const column = indexColumn(part)
      if (column.value) columns.push(column.value)
    }

    const name = lastIdentifier(match[1]!).toLowerCase()
    found.push({
      at: match.index,
      index: {
        name,
        table: content ? lastIdentifier(content).toLowerCase() : name,
        columns,
        unique: false,
        kind: 'fts',
      },
    })
  }
  return found
}

/** Combine both index declarations in source order. */
function parseSchemaIndexes(ddl: string): IndexInfo[] {
  return [...parseIndexesFromDdl(ddl), ...parseFtsVirtualTables(ddl)]
    .sort((a, b) => a.at - b.at)
    .map((located) => located.index)
}

export function introspectSchemaFromDdl(rawDdl: string): SchemaInfo {
  // Comments are documentation, not schema: strip them first so a `--` note
  // beside a column stays a note (and a commented-out statement is ignored).
  const ddl = stripSqlComments(rawDdl)
  const tables: TableInfo[] = []
  // Quoted identifiers are matched and unquoted, so names like "user data" or
  // "User" survive. The column block is read with balanced-paren scanning, and
  // the trailing semicolon is optional, so a final statement without a
  // terminator (or one followed by a comment) still parses.
  TABLE_HEAD_RE.lastIndex = 0
  UNQUALIFIED_TABLE_RE.lastIndex = 0

  // Walk both patterns in step and take whichever matched earliest, so a
  // schema-qualified name is not mistaken for an unqualified one.
  let nextQualified = TABLE_HEAD_RE.exec(ddl)
  let nextPlain = UNQUALIFIED_TABLE_RE.exec(ddl)

  for (;;) {
    const useQualified = nextQualified !== null && (nextPlain === null || nextQualified.index <= nextPlain.index)
    const match: RegExpExecArray | null = useQualified ? nextQualified : nextPlain
    if (!match) break

    const schema = useQualified && match[1] !== undefined ? unquoteIdent(match[1]).toLowerCase() : null
    // The table name may be followed by whitespace before the column block, so
    // the opening paren is located rather than assumed.
    const openIdx = findOpenParen(ddl, match.index + match[0].length)
    if (openIdx === -1) break
    const block = readBalancedBlock(ddl, openIdx)
    if (!block) break

    if (useQualified) {
      TABLE_HEAD_RE.lastIndex = block.end
      nextQualified = TABLE_HEAD_RE.exec(ddl)
    } else {
      UNQUALIFIED_TABLE_RE.lastIndex = block.end
      nextPlain = UNQUALIFIED_TABLE_RE.exec(ddl)
    }

    // Group 1 is the schema (qualified pattern) or the table name (plain
    // pattern); group 2 is the table name only for the qualified pattern.
    const rawName = useQualified ? match[2] : match[1]
    if (rawName === undefined) break
    const tableName = unquoteIdent(rawName).toLowerCase()

    const columns: ColumnInfo[] = []
    for (const rawPart of splitTopLevel(block.body)) {
      // Collapse newlines so a multi-line column definition reads as one unit.
      const trimmed = rawPart.replace(/\s+/g, ' ').trim()
      if (!trimmed) continue
      // Table constraints are statements, not columns — but the keyword must be
      // a whole word: `startsWith('CHECK')` also matched a column named
      // `checking_name`, silently dropping it (and every column starting with
      // "check", which a payments schema is full of).
      if (
        /^CONSTRAINT\b/i.test(trimmed) ||
        /^PRIMARY\s+KEY\b/i.test(trimmed) ||
        /^FOREIGN\s+KEY\b/i.test(trimmed) ||
        /^UNIQUE\b/i.test(trimmed) ||
        /^CHECK\s*\(/i.test(trimmed) ||
        /^EXCLUDE\b/i.test(trimmed)
      ) {
        continue
      }

      // A quoted name may contain spaces ("user data"), so the definition is
      // tokenised with quote awareness instead of split(/\s+/).
      const parsed = splitColumnDef(trimmed)
      if (!parsed) continue
      const colName = unquoteIdent(parsed.name)
      const rawType = parsed.type.toUpperCase()

      const maxLengthMatch = rawType.match(/VARCHAR\s*\(\s*(\d+)\s*\)/i)
      const maxLength = maxLengthMatch ? parseInt(maxLengthMatch[1]!, 10) : null
      // Type inference is ordered, and each test is deliberately narrow.
      //
      // Word boundaries alone are not enough: BIGSERIAL must normalise to
      // 'integer' even though SERIAL is mid-word, while CITEXT must NOT
      // normalise to 'text' for the same reason. So the integer test uses
      // explicit alternatives, and the time test runs first because
      // TIMESTAMPTZ contains TIMESTAMP, which contains DATE.
      //
      // Time types are returned raw on purpose. A timestamp is not a date, and
      // the `date-iso` catalog type matches only `data_type = 'date'`, so
      // reporting 'date' for a timestamp column would attach a date-only
      // validation regex to it. Types with no catalog equivalent (TIMESTAMPTZ,
      // CITEXT) also fall through, which is more honest than mislabelling them.
      // No leading \b on SERIAL: in BIGSERIAL / SMALLSERIAL it is mid-word, and
      // a boundary there would miss the most common auto-increment spelling.
      const isIntegerType =
        /\b(?:TINYINT|SMALLINT|MEDIUMINT|INTEGER|INT|BIGINT)\b|SERIAL/.test(rawType)
      const isTimeType = /\b(?:TIMESTAMPTZ|TIMESTAMP|TIME)\b/.test(rawType)
      const dataType = maxLengthMatch
        ? 'varchar'
        : isTimeType
          ? rawType
          : isIntegerType
            ? 'integer'
            : /\bDATE\b/.test(rawType)
              ? 'date'
              : /\bBOOL/.test(rawType)
                ? 'boolean'
                : /\bUUID\b/.test(rawType)
                  ? 'uuid'
                  : /\bJSON/.test(rawType)
                    ? 'json'
                    : /\bTEXT\b/.test(rawType)
                      ? 'text'
                      : rawType

      const originalRest = parsed.rest
      const rest = originalRest.toUpperCase()
      const isNullable = !/\bNOT\s+NULL\b/i.test(rest)
      // Capture a balanced call such as DEFAULT NOW() rather than stopping at
      // its first ')'.
      const defaultValueMatch =
        /\bDEFAULT\s+('(?:[^']|'')*'|"(?:[^"]|"")*"|[A-Za-z_][\w$]*(?:\s*\([^)]*\))?|-?[\d.]+|true|false)/i.exec(
          originalRest
        )
      const defaultValue = defaultValueMatch ? defaultValueMatch[1]! : null
      const isPrimaryKey = /\bPRIMARY\s+KEY\b/i.test(rest)

      const fkMatch = new RegExp(`REFERENCES\\s+(${QUALIFIED})\\s*\\(\\s*(${IDENT})\\s*\\)`, 'i').exec(trimmed)
      const foreignKey = fkMatch
        ? { table: unquoteIdent(fkMatch[1]!).toLowerCase(), column: unquoteIdent(fkMatch[2]!).toLowerCase() }
        : null

      columns.push({
        columnName: colName,
        dataType,
        isNullable,
        maxLength,
        defaultValue,
        isPrimaryKey,
        foreignKey,
        comment: null,
        enumValues: parseEnumValues(parsed.rest),
      })
    }

    tables.push({ tableName, schema: schema ?? 'public', columns })
  }

  attachColumnComments(ddl, tables)
  return { tables, indexes: parseSchemaIndexes(ddl) }
}