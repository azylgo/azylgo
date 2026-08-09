import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import * as baseSchema from "./schema";
import * as v118Schema from "./v118-schema";
import * as v118BundleSchema from "./v118-bundle-schema";
import * as v118SubjectSchema from "./v118-subject-schema";
import * as v118DeletionSchema from "./v118-deletion-schema";
import * as v118OnboardingDraftSchema from "./v118-onboarding-draft-schema";
import * as v120HandoverSchema from "./v120-handover-schema";
import * as intakeR1Schema from "./intake-r1-schema";
import * as intakeDocumentsSchema from "./intake-documents-schema";
import * as intakeProcessingSchema from "./intake-processing-schema";
import * as intakeTztcPhotoSchema from "./intake-tztc-photo-schema";
import * as detentionSessionSchema from "./detention-session-schema";
import * as userPreferencesSchema from "./user-preferences-schema";
import * as intakeRetentionSchema from "./intake-retention-schema";

type SitesEnv = CloudflareEnv & { DB?: D1Database };

const schema = {
  ...baseSchema,
  ...v118Schema,
  ...v118BundleSchema,
  ...v118SubjectSchema,
  ...v118DeletionSchema,
  ...v118OnboardingDraftSchema,
  ...v120HandoverSchema,
  ...intakeR1Schema,
  ...intakeDocumentsSchema,
  ...intakeProcessingSchema,
  ...intakeTztcPhotoSchema,
  ...detentionSessionSchema,
  ...userPreferencesSchema,
  ...intakeRetentionSchema,
};

export function getDb() {
  const db = (env as SitesEnv).DB;
  if (!db) {
    throw new Error(
      "Cloudflare D1 binding `DB` is unavailable. Set the `d1` field in .openai/hosting.json to `DB` or let your control plane inject the real binding values before using the database."
    );
  }

  return drizzle(db, { schema });
}
