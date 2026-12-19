import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { LEGACY_TABLES, type LegacyTable, type MysqlDumpRow, type MysqlDumpSummary, type SqlValue } from './types.js';

const LEGACY_TABLE_SET = new Set<string>(LEGACY_TABLES);

export interface StreamMysqlDumpOptions {
  filePath: string;
  tables?: readonly LegacyTable[];
  hashSource?: boolean;
  maxStatementBytes?: number;
  onRow: (row: MysqlDumpRow) => void | Promise<void>;
}

interface InsertState {
  table: string;
  columns: string[];
  allowed: boolean;
  statementLine: number;
  fragments: string[];
  bytes: number;
}

function parseInsertHeader(line: string): {
  table: string;
  columns: string[];
  remainder: string;
} | null {
  const match = line.match(/^INSERT INTO\s+`([^`]+)`\s+\((.*)\)\s+VALUES(?:\s*(.*))?$/);
  if (!match) return null;
  const columns = [...match[2].matchAll(/`([^`]+)`/g)].map((column) => column[1]);
  if (columns.length === 0) throw new Error('INSERT statement has no columns');
  if (new Set(columns).size !== columns.length) throw new Error('INSERT statement has duplicate columns');
  return { table: match[1], columns, remainder: match[3] || '' };
}

function statementComplete(fragment: string): boolean {
  return fragment.trimEnd().endsWith(';');
}

function decodeMysqlEscape(character: string): string {
  const escapes: Record<string, string> = {
    '0': '\0',
    b: '\b',
    n: '\n',
    r: '\r',
    t: '\t',
    Z: '\x1a',
    '\\': '\\',
    "'": "'",
    '"': '"',
  };
  return escapes[character] ?? character;
}

function parseQuotedValue(input: string, start: number): { value: string; next: number } {
  let value = '';
  let index = start + 1;
  while (index < input.length) {
    const character = input[index];
    if (character === '\\') {
      if (index + 1 >= input.length) throw new Error('Unterminated MySQL escape sequence');
      value += decodeMysqlEscape(input[index + 1]);
      index += 2;
      continue;
    }
    if (character === "'") {
      if (input[index + 1] === "'") {
        value += "'";
        index += 2;
        continue;
      }
      return { value, next: index + 1 };
    }
    value += character;
    index += 1;
  }
  throw new Error('Unterminated quoted MySQL value');
}

function parseUnquotedValue(input: string, start: number): { value: SqlValue; next: number } {
  let index = start;
  while (index < input.length && input[index] !== ',' && input[index] !== ')') index += 1;
  const token = input.slice(start, index).trim();
  if (!token) throw new Error('Empty unquoted MySQL value');
  if (/^NULL$/i.test(token)) return { value: null, next: index };
  const hexMatch = token.match(/^(?:_binary\s+)?0x([0-9a-f]*)$/i);
  if (hexMatch) {
    if (hexMatch[1].length % 2 !== 0) throw new Error('MySQL hex value has an odd number of digits');
    return { value: Buffer.from(hexMatch[1], 'hex'), next: index };
  }
  return { value: token, next: index };
}

export function parseInsertRows(input: string, expectedColumns: number): SqlValue[][] {
  const rows: SqlValue[][] = [];
  let index = 0;
  const skipWhitespace = () => {
    while (index < input.length && /\s/.test(input[index])) index += 1;
  };

  while (index < input.length) {
    skipWhitespace();
    if (input[index] === ',') {
      index += 1;
      skipWhitespace();
    }
    if (index >= input.length) break;
    if (input[index] !== '(') throw new Error(`Malformed INSERT tuple near offset ${index}`);
    index += 1;
    const row: SqlValue[] = [];

    while (index < input.length) {
      skipWhitespace();
      const parsed = input[index] === "'"
        ? parseQuotedValue(input, index)
        : parseUnquotedValue(input, index);
      row.push(parsed.value);
      index = parsed.next;
      skipWhitespace();
      if (input[index] === ',') {
        index += 1;
        continue;
      }
      if (input[index] === ')') {
        index += 1;
        break;
      }
      throw new Error(`Malformed INSERT row near offset ${index}`);
    }

    if (row.length !== expectedColumns) {
      throw new Error(`INSERT row has ${row.length} values; expected ${expectedColumns}`);
    }
    rows.push(row);
    skipWhitespace();
    if (index < input.length && input[index] !== ',') {
      throw new Error(`Unexpected content after INSERT row near offset ${index}`);
    }
  }
  return rows;
}

async function emitInsertRows(state: InsertState, onRow: StreamMysqlDumpOptions['onRow']): Promise<number> {
  const joined = state.fragments.join('\n').trimEnd();
  const valuesSql = joined.endsWith(';') ? joined.slice(0, -1) : joined;
  const rows = parseInsertRows(valuesSql, state.columns.length);
  for (let rowNumber = 0; rowNumber < rows.length; rowNumber += 1) {
    await onRow({
      table: state.table as LegacyTable,
      columns: state.columns,
      values: rows[rowNumber],
      statementLine: state.statementLine,
      rowNumber: rowNumber + 1,
    });
  }
  return rows.length;
}

export async function streamMysqlDump(options: StreamMysqlDumpOptions): Promise<MysqlDumpSummary> {
  const selectedTables = new Set<string>(options.tables ?? LEGACY_TABLES);
  for (const table of selectedTables) {
    if (!LEGACY_TABLE_SET.has(table)) throw new Error(`Table ${table} is not allowlisted`);
  }

  const file = await stat(options.filePath);
  if (!file.isFile()) throw new Error('MySQL dump path is not a file');
  const input = createReadStream(options.filePath);
  const hash = options.hashSource === false ? null : createHash('sha256');
  if (hash) input.on('data', (chunk) => {
    hash.update(chunk);
  });
  const lines = createInterface({ input, crlfDelay: Infinity });
  const summary: MysqlDumpSummary = {
    bytesRead: file.size,
    sourceSha256: null,
    statementsRead: 0,
    ignoredStatements: 0,
    rowsByTable: {},
  };
  const maxStatementBytes = options.maxStatementBytes ?? 128 * 1024 * 1024;
  let state: InsertState | null = null;
  let lineNumber = 0;

  for await (const line of lines) {
    lineNumber += 1;
    if (!state) {
      const header = parseInsertHeader(line);
      if (!header) continue;
      const allowed = selectedTables.has(header.table) && LEGACY_TABLE_SET.has(header.table);
      state = {
        table: header.table,
        columns: header.columns,
        allowed,
        statementLine: lineNumber,
        fragments: [],
        bytes: 0,
      };
      summary.statementsRead += 1;
      if (!allowed) summary.ignoredStatements += 1;
      if (header.remainder) {
        if (allowed) {
          state.fragments.push(header.remainder);
          state.bytes += Buffer.byteLength(header.remainder);
        }
        if (statementComplete(header.remainder)) {
          if (allowed) {
            const count = await emitInsertRows(state, options.onRow);
            const table = state.table as LegacyTable;
            summary.rowsByTable[table] = (summary.rowsByTable[table] || 0) + count;
          }
          state = null;
        }
      }
      continue;
    }

    if (state.allowed) {
      state.fragments.push(line);
      state.bytes += Buffer.byteLength(line) + 1;
      if (state.bytes > maxStatementBytes) {
        throw new Error(`Allowlisted ${state.table} INSERT exceeds the statement size limit`);
      }
    }

    if (statementComplete(line)) {
      if (state.allowed) {
        const count = await emitInsertRows(state, options.onRow);
        const table = state.table as LegacyTable;
        summary.rowsByTable[table] = (summary.rowsByTable[table] || 0) + count;
      }
      state = null;
    }
  }

  if (state) throw new Error(`Unterminated INSERT statement beginning on line ${state.statementLine}`);
  summary.sourceSha256 = hash?.digest('hex') ?? null;
  return summary;
}

export function rowToObject(row: MysqlDumpRow): Record<string, SqlValue> {
  if (row.columns.length !== row.values.length) throw new Error('MySQL row shape mismatch');
  return Object.fromEntries(row.columns.map((column, index) => [column, row.values[index]]));
}

export function columnValue(row: MysqlDumpRow, column: string): SqlValue | undefined {
  const index = row.columns.indexOf(column);
  return index === -1 ? undefined : row.values[index];
}

export function stringValue(value: SqlValue | undefined): string | null {
  if (value == null) return null;
  if (Buffer.isBuffer(value)) throw new Error('Expected scalar SQL value but received binary data');
  return value;
}

export function bufferValue(value: SqlValue | undefined): Buffer {
  if (!Buffer.isBuffer(value)) throw new Error('Expected binary SQL value');
  return value;
}
