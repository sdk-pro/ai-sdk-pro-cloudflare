import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  BeginTransactionCommand,
  CommitTransactionCommand,
  ExecuteStatementCommand,
  RollbackTransactionCommand,
} from "@aws-sdk/client-rds-data";
import { createRdsDataClient, getAwsDataApiConfig } from "../lib/aws-auth-db";

async function main(): Promise<void> {
  const config = getAwsDataApiConfig();
  const client = createRdsDataClient();
  const migrations = [
    "0001_platform.sql",
    "0006_platform_tokens.sql",
    "0007_deployment_intake.sql",
    "0008_preview_dispatch.sql",
    "0009_workspace_data.sql",
  ];

  for (const name of migrations) {
    const migration = await readFile(resolve(__dirname, "..", "migrations", name), "utf8");
    const statements = migration
      .split(";")
      .map(statement => statement.replace(/^\s*--.*$/gm, "").trim())
      .filter(Boolean);
    const begun = await client.send(new BeginTransactionCommand({
      resourceArn: config.resourceArn,
      secretArn: config.secretArn,
      database: config.database,
    }));
    if (!begun.transactionId) throw new Error("AWS Data API did not start a migration transaction.");
    try {
      for (const sql of statements) {
        await client.send(new ExecuteStatementCommand({
          resourceArn: config.resourceArn,
          secretArn: config.secretArn,
          database: config.database,
          transactionId: begun.transactionId,
          sql,
        }));
      }
      await client.send(new CommitTransactionCommand({
        resourceArn: config.resourceArn,
        secretArn: config.secretArn,
        transactionId: begun.transactionId,
      }));
      console.log(`Applied AWS Aurora migration ${name}.`);
    } catch (error) {
      await client.send(new RollbackTransactionCommand({
        resourceArn: config.resourceArn,
        secretArn: config.secretArn,
        transactionId: begun.transactionId,
      })).catch(() => undefined);
      throw error;
    }
  }
}

void main().catch(error => {
  console.error("AWS Aurora migration failed.", error instanceof Error ? error.message : "unknown");
  process.exitCode = 1;
});
