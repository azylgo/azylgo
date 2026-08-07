import { defineConfig } from "drizzle-kit";

export default defineConfig({
  out: "./drizzle",
  schema: ["./db/schema.ts", "./db/v118-schema.ts", "./db/v118-bundle-schema.ts"],
  dialect: "sqlite",
});
