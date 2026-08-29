import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { isIntakeR1SelfAccount } from "../db/portal.ts";

const account = (roles, mode) => ({
  id: "account-server-gate",
  email: "server-gate@example.org",
  displayName: "Server Gate",
  emailVerified: true,
  roles,
  mode,
});

test("Intake R1 accepts exactly one applicant self role", () => {
  assert.equal(isIntakeR1SelfAccount(account(["applicant"], "self")), true);
  assert.equal(isIntakeR1SelfAccount(account([], "self")), false);
  assert.equal(isIntakeR1SelfAccount(account(["helper"], "helper")), false);
  assert.equal(isIntakeR1SelfAccount(account(["lawyer"], "helper")), false);
  assert.equal(isIntakeR1SelfAccount(account(["applicant", "helper"], "helper")), false);
});

test("the same pure server guard protects intake storage and the self workspace", async () => {
  const [storage, accountPage] = await Promise.all([
    readFile(new URL("../db/intake-r1.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/konto/page.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(storage, /!lookup\.account \|\| !isIntakeR1SelfAccount\(lookup\.account\)/);
  assert.match(accountPage, /isIntakeR1SelfAccount\(accountContext\.account\)/);
  assert.match(
    accountPage,
    /accountContext\.account\.roles\.length === 0\) redirect\("\/onboarding"\)/,
  );
  assert.match(accountPage, /getDashboard\(user, accountContext\)/);
});
