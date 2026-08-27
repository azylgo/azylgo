import assert from "node:assert/strict";
import test from "node:test";

function portalUser(id) {
  return {
    authUserId: `auth-account-mode-${id}`,
    authSessionId: `session-account-mode-${id}`,
    displayName: `Account Mode ${id}`,
    email: `account-mode-${id}@example.org`,
    emailVerified: true,
    fullName: null,
  };
}

async function withD1(t, callback) {
  const { Miniflare } = await import("miniflare");
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    compatibilityDate: "2026-05-22",
    d1Databases: ["DB"],
  });
  t.after(async () => {
    delete globalThis.__AZYLGO_TEST_ENV__;
    await mf.dispose();
  });

  const { DB } = await mf.getBindings();
  globalThis.__AZYLGO_TEST_ENV__ = { DB };
  const [{ ensureAccount }, registration] = await Promise.all([
    import("../db/portal.ts"),
    import("../db/v118-representative-onboarding.ts"),
  ]);
  await callback({ DB, ensureAccount, ...registration });
}

async function selectionState(DB, accountId) {
  const [roles, preferences, configurations, portalAudits, configurationAudits] = await Promise.all([
    DB.prepare(
      `SELECT role FROM account_roles
       WHERE account_id = ? AND source = 'self'
       ORDER BY role`,
    ).bind(accountId).all(),
    DB.prepare(
      "SELECT preferred_locale FROM v118_account_preferences WHERE account_id = ?",
    ).bind(accountId).all(),
    DB.prepare(
      `SELECT profile_kind, verification_status
       FROM v118_representative_configurations WHERE account_id = ?`,
    ).bind(accountId).all(),
    DB.prepare(
      `SELECT metadata_json FROM audit_events
       WHERE actor_account_id = ? AND action = 'account.role_added'`,
    ).bind(accountId).all(),
    DB.prepare(
      `SELECT metadata_json FROM v118_audit_events
       WHERE account_id = ? AND action = 'v118.account_configured'`,
    ).bind(accountId).all(),
  ]);
  return {
    roles: roles.results,
    preferences: preferences.results,
    configurations: configurations.results,
    portalAudits: portalAudits.results,
    configurationAudits: configurationAudits.results,
  };
}

function assertSingleAuditState(state) {
  assert.equal(state.preferences.length, 1);
  assert.equal(state.portalAudits.length, 1);
  assert.equal(state.configurationAudits.length, 1);
}

test("identical concurrent mode selections are idempotent in D1", async (t) => {
  await withD1(t, async ({ DB, ensureAccount, configureV118Registration }) => {
    const user = portalUser("identical");
    const { account } = await ensureAccount(user);
    const attempts = await Promise.allSettled(Array.from(
      { length: 8 },
      () => configureV118Registration(user, "helper", "representative", "pl"),
    ));

    assert.equal(attempts.filter(({ status }) => status === "fulfilled").length, 8);
    const state = await selectionState(DB, account.id);
    assert.deepEqual(state.roles, [{ role: "helper" }]);
    assert.deepEqual(state.preferences, [{ preferred_locale: "pl" }]);
    assert.deepEqual(state.configurations, [{
      profile_kind: "authorized_representative",
      verification_status: "self_declared",
    }]);
    assertSingleAuditState(state);
  });
});

test("different account modes race through one conditional CAS", async (t) => {
  await withD1(t, async ({ DB, ensureAccount, configureV118Registration }) => {
    const user = portalUser("different-modes");
    const { account } = await ensureAccount(user);
    const attempts = await Promise.allSettled([
      configureV118Registration(user, "applicant", "not_applicable", "pl"),
      configureV118Registration(user, "helper", "representative", "pl"),
    ]);

    assert.equal(attempts.filter(({ status }) => status === "fulfilled").length, 1);
    const rejected = attempts.find(({ status }) => status === "rejected");
    assert.equal(rejected?.reason?.name, "PortalActionError");
    assert.equal(rejected?.reason?.status, 409);

    const state = await selectionState(DB, account.id);
    assert.equal(state.roles.length, 1);
    assertSingleAuditState(state);
    if (state.roles[0].role === "applicant") {
      assert.deepEqual(state.configurations, []);
    } else {
      assert.deepEqual(state.roles, [{ role: "helper" }]);
      assert.deepEqual(state.configurations, [{
        profile_kind: "authorized_representative",
        verification_status: "self_declared",
      }]);
    }
  });
});

test("different helper subtypes cannot overwrite the first configuration", async (t) => {
  await withD1(t, async ({ DB, ensureAccount, configureV118Registration }) => {
    const user = portalUser("different-helper-kinds");
    const { account } = await ensureAccount(user);
    const attempts = await Promise.allSettled([
      configureV118Registration(user, "helper", "helper", "uk"),
      configureV118Registration(user, "helper", "representative", "uk"),
    ]);

    assert.equal(attempts.filter(({ status }) => status === "fulfilled").length, 1);
    const rejected = attempts.find(({ status }) => status === "rejected");
    assert.equal(rejected?.reason?.status, 409);

    const state = await selectionState(DB, account.id);
    assert.deepEqual(state.roles, [{ role: "helper" }]);
    assert.equal(state.configurations.length, 1);
    assert.ok([
      "ordinary_helper",
      "authorized_representative",
    ].includes(state.configurations[0].profile_kind));
    assert.equal(state.configurations[0].verification_status, "self_declared");
    assertSingleAuditState(state);
  });
});

test("a failed audit rolls the role, preference and configuration back together", async (t) => {
  await withD1(t, async ({
    DB,
    ensureAccount,
    ensureV118RegistrationSchema,
    configureV118Registration,
  }) => {
    const user = portalUser("rollback");
    const { account } = await ensureAccount(user);
    await ensureV118RegistrationSchema(DB);
    await DB.prepare(`CREATE TRIGGER reject_account_mode_audit
      BEFORE INSERT ON v118_audit_events
      WHEN NEW.action = 'v118.account_configured'
      BEGIN
        SELECT RAISE(ABORT, 'forced account-mode audit failure');
      END`).run();

    await assert.rejects(
      configureV118Registration(user, "lawyer", "lawyer", "pl"),
      /forced account-mode audit failure/,
    );
    const rolledBack = await selectionState(DB, account.id);
    assert.deepEqual(rolledBack, {
      roles: [],
      preferences: [],
      configurations: [],
      portalAudits: [],
      configurationAudits: [],
    });

    await DB.prepare("DROP TRIGGER reject_account_mode_audit").run();
    await configureV118Registration(user, "lawyer", "lawyer", "pl");
    const retried = await selectionState(DB, account.id);
    assert.deepEqual(retried.roles, [{ role: "lawyer" }]);
    assert.deepEqual(retried.preferences, [{ preferred_locale: "pl" }]);
    assert.deepEqual(retried.configurations, [{
      profile_kind: "lawyer",
      verification_status: "self_declared",
    }]);
    assertSingleAuditState(retried);
  });
});
