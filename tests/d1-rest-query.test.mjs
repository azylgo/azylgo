import assert from "node:assert/strict";
import test from "node:test";

import { normalizeD1RestQuery } from "../scripts/verify-production-live-auth-flow.mjs";

test("D1 REST query bodies serialize supported parameters as strings", () => {
  assert.deepEqual(
    normalizeD1RestQuery({
      batch: [
        { sql: "SELECT ? AS text_value", params: ["value"] },
        {
          sql: `SELECT CAST(? AS INTEGER) AS numeric_value,
            CAST(? AS INTEGER) AS true_value, CAST(? AS INTEGER) AS false_value`,
          params: [7, true, false],
        },
      ],
    }),
    {
      batch: [
        { sql: "SELECT ? AS text_value", params: ["value"] },
        {
          sql: `SELECT CAST(? AS INTEGER) AS numeric_value,
            CAST(? AS INTEGER) AS true_value, CAST(? AS INTEGER) AS false_value`,
          params: ["7", "1", "0"],
        },
      ],
    },
  );
});

test("D1 REST query bodies reject unsupported parameter types", () => {
  assert.throws(
    () => normalizeD1RestQuery({ sql: "SELECT ?", params: [{ unsafe: true }] }),
    /parameter is invalid/,
  );
  assert.throws(
    () => normalizeD1RestQuery({ sql: "SELECT ?", params: [1.5] }),
    /parameter is invalid/,
  );
});
