import "server-only";

import { RDSDataClient } from "@aws-sdk/client-rds-data";
import { drizzle } from "drizzle-orm/aws-data-api/pg";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { authTables } from "./db/schema";

type AwsBinding = {
  handle(request: Record<string, unknown>): Promise<unknown>;
};

type AuthEnvironment = {
  AWS_RDS?: AwsBinding;
  AWS_RDS_RESOURCE_ARN?: string;
  AWS_RDS_SECRET_ARN?: string;
  AWS_RDS_DATABASE?: string;
  AWS_REGION?: string;
};

export function getAwsDataApiConfig() {
  let env: AuthEnvironment = process.env;
  let isWorker = false;
  try {
    env = getCloudflareContext().env as unknown as AuthEnvironment;
    isWorker = true;
  } catch {
    // Local scripts can use the AWS SDK default credential chain. Workers
    // must receive AWS_RDS as a federated credential binding.
  }

  const resourceArn = env.AWS_RDS_RESOURCE_ARN?.trim() ||
    process.env.AWS_RDS_RESOURCE_ARN?.trim();
  const secretArn = env.AWS_RDS_SECRET_ARN?.trim() ||
    process.env.AWS_RDS_SECRET_ARN?.trim();
  if (!resourceArn || !secretArn)
    throw new Error("Set AWS_RDS_RESOURCE_ARN and AWS_RDS_SECRET_ARN for Aurora Data API.");

  return {
    env,
    isWorker,
    region: env.AWS_REGION?.trim() || process.env.AWS_REGION?.trim() || "us-west-2",
    database: env.AWS_RDS_DATABASE?.trim() || process.env.AWS_RDS_DATABASE?.trim() || "postgres",
    resourceArn,
    secretArn,
  };
}

export function createRdsDataClient() {
  const config = getAwsDataApiConfig();
  if (config.isWorker && !config.env.AWS_RDS)
    throw new Error("Configure the AWS_RDS federated credential binding on this Worker.");
  if (config.env.AWS_RDS) {
    return new RDSDataClient({
      region: config.region,
      // Cloudflare replaces placeholder credentials and signs through its
      // federated binding without exposing AWS keys inside the Worker.
      credentials: { accessKeyId: "binding", secretAccessKey: "binding" },
      requestHandler: {
        handle: request => config.env.AWS_RDS!.handle({ ...request }) as never,
      } as never,
    });
  }
  return new RDSDataClient({ region: config.region });
}

export function getAwsAuthDb() {
  const config = getAwsDataApiConfig();
  const client = createRdsDataClient();
  return drizzle(client, {
    database: config.database,
    resourceArn: config.resourceArn,
    secretArn: config.secretArn,
    schema: authTables,
  });
}
