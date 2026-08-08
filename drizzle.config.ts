import { defineConfig } from "drizzle-kit";

export default defineConfig({
  out: "./drizzle",
  schema: [
    "./db/schema.ts",
    "./db/v118-schema.ts",
    "./db/v118-bundle-schema.ts",
    "./db/v118-subject-schema.ts",
    "./db/v118-deletion-schema.ts",
    "./db/v118-onboarding-draft-schema.ts",
    "./db/v120-handover-schema.ts",
    "./db/v127-schema.ts",
  ],
  dialect: "sqlite",
});
