import "server-only";

import {
  BeginTransactionCommand,
  CommitTransactionCommand,
  ExecuteStatementCommand,
  RollbackTransactionCommand,
  type SqlParameter,
} from "@aws-sdk/client-rds-data";
import { createRdsDataClient, getAwsDataApiConfig, getAwsAuthDb } from "../aws-auth-db";

export type PlatformDatabase = ReturnType<typeof getAwsAuthDb>;
type Row = Record<string, unknown>;
type SqlTag = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<Row[]>;
export type PlatformSql = SqlTag & {
  begin(callback: (transaction: SqlTag) => Promise<unknown[]> | unknown[]): Promise<unknown[]>;
};

function toParameter(name: string, value: unknown): SqlParameter {
  if (value === null || value === undefined) return { name, value: { isNull: true } };
  if (typeof value === "boolean") return { name, value: { booleanValue: value } };
  if (typeof value === "number") {
    return Number.isInteger(value)
      ? { name, value: { longValue: value } }
      : { name, value: { doubleValue: value } };
  }
  if (typeof value === "bigint") return { name, value: { stringValue: value.toString() } };
  if (value instanceof Date) return { name, value: { stringValue: value.toISOString() } };
  if (value instanceof Uint8Array) return { name, value: { blobValue: value } };
  return { name, value: { stringValue: String(value) } };
}

function decodeRecords(result: {
  formattedRecords?: string;
  records?: Array<Array<unknown>>;
  columnMetadata?: Array<{ label?: string; name?: string }>;
}): Row[] {
  if (result.formattedRecords) {
    const parsed = JSON.parse(result.formattedRecords) as Row[];
    return Array.isArray(parsed) ? parsed : [];
  }
  const columns = result.columnMetadata ?? [];
  return (result.records ?? []).map(record => {
    const row: Row = {};
    record.forEach((rawField, index) => {
      const column = columns[index];
      const key = column?.label || column?.name || String(index);
      const field = (rawField && typeof rawField === "object" ? rawField : {}) as {
        stringValue?: string;
        longValue?: number;
        doubleValue?: number;
        booleanValue?: boolean;
      };
      if (field.stringValue !== undefined) row[key] = field.stringValue;
      else if (field.longValue !== undefined) row[key] = field.longValue;
      else if (field.doubleValue !== undefined) row[key] = field.doubleValue;
      else if (field.booleanValue !== undefined) row[key] = field.booleanValue;
      else row[key] = null;
    });
    return row;
  });
}

function interpolate(strings: TemplateStringsArray, values: unknown[]) {
  let text = strings[0] ?? "";
  const parameters = values.map((value, index) => {
    text += `:${"p" + index} ${strings[index + 1] ?? ""}`;
    return toParameter("p" + index, value);
  });
  return { sql: text, parameters };
}

function createTag(transactionId?: string): SqlTag {
  const config = getAwsDataApiConfig();
  const client = createRdsDataClient();
  return async (strings, ...values) => {
    const query = interpolate(strings, values);
    const result = await client.send(new ExecuteStatementCommand({
      resourceArn: config.resourceArn,
      secretArn: config.secretArn,
      database: config.database,
      sql: query.sql,
      parameters: query.parameters,
      transactionId,
      formatRecordsAs: "JSON",
    }));
    return decodeRecords(result);
  };
}

export function getPlatformSql(): PlatformSql | null {
  try {
    const config = getAwsDataApiConfig();
    const client = createRdsDataClient();
    const tag = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const query = interpolate(strings, values);
      const result = await client.send(new ExecuteStatementCommand({
        resourceArn: config.resourceArn,
        secretArn: config.secretArn,
        database: config.database,
        sql: query.sql,
        parameters: query.parameters,
        formatRecordsAs: "JSON",
      }));
      return decodeRecords(result);
    }) as PlatformSql;

    tag.begin = async callback => {
      const begun = await client.send(new BeginTransactionCommand({
        resourceArn: config.resourceArn,
        secretArn: config.secretArn,
        database: config.database,
      }));
      if (!begun.transactionId) throw new Error("AWS Data API did not start a transaction.");
      const transaction = createTag(begun.transactionId);
      try {
        const result = await callback(transaction);
        const resolved = Array.isArray(result) ? await Promise.all(result) : [result];
        await client.send(new CommitTransactionCommand({
          resourceArn: config.resourceArn,
          secretArn: config.secretArn,
          transactionId: begun.transactionId,
        }));
        return resolved;
      } catch (error) {
        await client.send(new RollbackTransactionCommand({
          resourceArn: config.resourceArn,
          secretArn: config.secretArn,
          transactionId: begun.transactionId,
        })).catch(() => undefined);
        throw error;
      }
    };
    return tag;
  } catch {
    return null;
  }
}

export function getPlatformDb(): PlatformDatabase | null {
  try {
    return getAwsAuthDb();
  } catch {
    return null;
  }
}

export async function resetDatabaseClientsForTests(): Promise<void> {
  // RDS Data API has no persistent socket to close.
}
