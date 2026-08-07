import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import * as baseSchema from "./schema";
import * as v118Schema from "./v118-schema";
import * as v118BundleSchema from "./v118-bundle-schema";

type SitesEnv = CloudflareEnv & { DB?: D1Database };

const schema = { ...baseSchema, ...v118Schema, ...v118BundleSchema };

export function getDb() {
  const db = (env as SitesEnv).DB;
  if (!db) {
    throw new Error(
      "Cloudflare D1 binding `DB` is unavailable. Set the `d1` field in .openai/hosting.json to `DB` or let your control plane inject the real binding values before using the database."
    );
  }

  return drizzle(db, { schema });
}
