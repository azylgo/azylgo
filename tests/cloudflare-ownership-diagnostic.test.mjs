import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  diagnoseCloudflareOwnership,
  TARGET_ACCOUNT_ID,
  TARGET_DATABASE_ID,
} from "../scripts/diagnose-cloudflare-ownership.mjs";

const zoneId = "2".repeat(32);
const apiTokenId = "4".repeat(32);
const auditTokenId = "5".repeat(32);
const tokensWriteId = "6".repeat(32);
const settingsWriteId = "7".repeat(32);
const tokensReadId = "a".repeat(32);
const apiToken = "legacy-api-token-value";
const auditToken = "audit-api-token-value";

function response(result, status = 200, resultInfo) {
  return new Response(JSON.stringify({
    success: status < 400,
    result,
    ...(resultInfo ? { result_info: resultInfo } : {}),
  }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function exactPolicies({
  wildcard = false,
  permissionGroups = [{ id: tokensWriteId }, { id: settingsWriteId }],
  denyPermissionGroups = [],
} = {}) {
  const resource = wildcard
    ? "com.cloudflare.api.account.*"
    : `com.cloudflare.api.account.${TARGET_ACCOUNT_ID}`;
  const policies = [{
    effect: "allow",
    permission_groups: permissionGroups,
    resources: { [resource]: "*" },
  }];
  if (denyPermissionGroups.length > 0) {
    policies.push({
      effect: "deny",
      permission_groups: denyPermissionGroups,
      resources: { [resource]: "*" },
    });
  }
  return policies;
}

function pageInfo(totalPages, totalCount) {
  return { page: 1, per_page: 50, total_pages: totalPages, total_count: totalCount };
}

function createCloudflareFetch({
  apiVerifyMode = "account",
  auditVerifyMode = "user",
  apiDetailStatus = 200,
  auditDetailStatus = 200,
  auditZoneDenied = true,
  wildcardPolicy = false,
  zoneIdForAudit = zoneId,
  unknownWorkerNames = false,
  bearerMembershipStatus = "accepted",
  bearerMembershipRoles = ["Super Administrator - All Privileges"],
  bearerApiAccessEnabled,
  membershipsTotalPages = 1,
  permissionGroups = [{ id: tokensWriteId }, { id: settingsWriteId }],
  denyPermissionGroups = [],
  permissionGroupMode = "valid",
  accountPermissionGroupsDeniedForUser = false,
} = {}) {
  const requests = [];
  const tokenId = (token) => (token === apiToken ? apiTokenId : auditTokenId);
  const verifyMode = (token) => (token === apiToken ? apiVerifyMode : auditVerifyMode);
  const detailStatus = (token) => (token === apiToken ? apiDetailStatus : auditDetailStatus);

  const fetchImpl = async (input, init) => {
    const url = new URL(input);
    const token = init.headers.authorization.replace(/^Bearer /, "");
    const mode = verifyMode(token);
    requests.push({ url, token, init });

    const accountVerify = url.pathname
      === `/client/v4/accounts/${TARGET_ACCOUNT_ID}/tokens/verify`;
    const userVerify = url.pathname === "/client/v4/user/tokens/verify";
    if (accountVerify || userVerify) {
      if (mode === "ambiguous") return response({ id: tokenId(token), status: "active" });
      if (mode === "account_other_429") {
        return accountVerify
          ? response({ id: tokenId(token), status: "active" })
          : response(null, 429);
      }
      if (mode === "account_other_invalid_json") {
        return accountVerify
          ? response({ id: tokenId(token), status: "active" })
          : new Response("not-json", { status: 403 });
      }
      const expected = mode === "account" ? accountVerify : userVerify;
      return expected
        ? response({ id: tokenId(token), status: "active" })
        : response(null, 403);
    }

    const detailPath = mode === "account"
      ? `/client/v4/accounts/${TARGET_ACCOUNT_ID}/tokens/${tokenId(token)}`
      : `/client/v4/user/tokens/${tokenId(token)}`;
    if (url.pathname === detailPath) {
      const status = detailStatus(token);
      return status === 200
        ? response({
          id: tokenId(token),
          status: "active",
          name: "Private token name",
          policies: exactPolicies({
            wildcard: wildcardPolicy,
            permissionGroups,
            denyPermissionGroups,
          }),
        })
        : response(null, status);
    }

    if (url.pathname.endsWith("/tokens/permission_groups")) {
      const isAccountEndpoint = url.pathname.includes(`/accounts/${TARGET_ACCOUNT_ID}/tokens/`);
      if (accountPermissionGroupsDeniedForUser && mode === "user" && isAccountEndpoint) {
        return response(null, 403);
      }
      if (permissionGroupMode === "denied") return response(null, 403);
      if (permissionGroupMode === "indeterminate") return response(null, 429);
      const requestedName = url.searchParams.get("name");
      const expectedId = requestedName === "Account API Tokens Write"
        ? tokensWriteId
        : settingsWriteId;
      if (permissionGroupMode === "bounded") {
        return response([], 200, {
          page: 1,
          per_page: 50,
          total_count: 1_050,
        });
      }
      const page = Number(url.searchParams.get("page") || 1);
      if (permissionGroupMode === "second_page" && page === 1) {
        return response(Array.from({ length: 50 }, (_, index) => ({
          id: (index + 100).toString(16).padStart(32, "0"),
          name: `Unrelated permission ${index}`,
          scopes: ["com.cloudflare.api.account"],
        })), 200, {
          page: 1,
          per_page: 50,
          total_count: 51,
        });
      }
      const scope = permissionGroupMode === "wrong_scope"
        ? "com.cloudflare.api.user"
        : "com.cloudflare.api.account";
      const result = [{
        id: expectedId,
        name: requestedName,
        scopes: [scope],
      }];
      if (permissionGroupMode === "duplicate") {
        result.push({
          id: "b".repeat(32),
          name: requestedName,
          scopes: [scope],
        });
      }
      if (permissionGroupMode === "filtered_total_count") {
        return response(result, 200, {
          count: result.length,
          page,
          per_page: 20,
          total_count: 2_000,
        });
      }
      return response(result, 200, {
        page,
        per_page: 50,
        total_count: permissionGroupMode === "second_page" ? 51 : result.length,
      });
    }
    if (url.pathname.endsWith("/tokens")) {
      return response([{ id: tokenId(token), name: "Private token name" }]);
    }
    if (url.pathname === `/client/v4/accounts/${TARGET_ACCOUNT_ID}`) {
      return response({ id: TARGET_ACCOUNT_ID, name: "Private account name" });
    }

    const page = Number(url.searchParams.get("page") || 1);
    if (url.pathname === "/client/v4/memberships") {
      return response([{
        account: { id: TARGET_ACCOUNT_ID, name: "Private account name" },
        status: bearerMembershipStatus,
        ...(bearerApiAccessEnabled === undefined
          ? {}
          : { api_access_enabled: bearerApiAccessEnabled }),
        ...(bearerMembershipRoles === null
          ? {}
          : { roles: bearerMembershipRoles }),
      }], 200, {
        ...pageInfo(membershipsTotalPages, membershipsTotalPages),
        page,
      });
    }
    if (url.pathname === "/client/v4/zones") {
      if (token === auditToken && auditZoneDenied) return response(null, 403);
      return response([{
        id: token === auditToken ? zoneIdForAudit : zoneId,
        name: "azylgo.pl",
        status: "active",
        account: { id: TARGET_ACCOUNT_ID, name: "Private account name" },
      }]);
    }
    if (url.pathname.endsWith("/workers/scripts/azylgo/settings")) {
      return response({
        bindings: ["AI", "AUTH_EMAIL", "BUCKET", "DB", "INTAKE_PII_KEY_CURRENT",
          "INTAKE_PII_KEY_ID", ...(unknownWorkerNames ? ["PRIVATE_UNKNOWN_BINDING"] : [])]
          .map((name) => ({ name })),
      });
    }
    if (url.pathname.endsWith("/workers/scripts/azylgo/secrets")) {
      return response(["APPLE_CLIENT_ID", "APPLE_CLIENT_SECRET", "AZYLGO_RELEASE_SMOKE_SECRET",
        "BETTER_AUTH_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET",
        ...(unknownWorkerNames ? ["PRIVATE_UNKNOWN_SECRET"] : [])]
        .map((name) => ({ name, type: "secret_text" })));
    }
    if (url.pathname.endsWith(`/d1/database/${TARGET_DATABASE_ID}`)) {
      return response({ uuid: TARGET_DATABASE_ID, name: "azylgo-portal" });
    }
    if (url.pathname.endsWith("/r2/buckets/azylgo-documents")) {
      return response({ name: "azylgo-documents", jurisdiction: "eu" });
    }
    if (url.pathname.endsWith("/subscriptions")) {
      return response([{
        state: "Paid",
        price: 99,
        rate_plan: { id: "pro", public_name: "Private plan label" },
      }]);
    }
    if (url.pathname.endsWith("/workers/account-settings")) {
      return response({ default_usage_model: "standard", private_field: "private-plan-value" });
    }
    if (url.pathname.endsWith("/dns_records")) {
      return response([{ name: "azylgo.pl", content: "private-dns-value" }]);
    }
    if (url.pathname.endsWith("/email/sending/subdomains")) {
      return response([{ subdomain: "auth.azylgo.pl", private_field: "private-mail-value" }]);
    }
    if (url.pathname.endsWith("/email/routing/dns")) return response({ record: [] });
    if (url.pathname.endsWith("/email/routing/rules")) {
      return response([{ name: "Private routing rule", actions: ["private-destination"] }]);
    }
    if (url.pathname.endsWith("/email/routing")) return response({ enabled: true });
    if (url.pathname.endsWith("/workers/domains")) {
      return response([{ hostname: "azylgo.pl", zone_id: zoneId, zone_name: "azylgo.pl" }]);
    }
    throw new Error(`Unexpected read-only probe ${url.pathname}${url.search}`);
  };
  return { fetchImpl, requests };
}

test("diagnostic proves effective policy writes and exact production resources", async () => {
  const { fetchImpl, requests } = createCloudflareFetch();
  const matrix = await diagnoseCloudflareOwnership({
    environment: {
      CLOUDFLARE_API_TOKEN: apiToken,
      CLOUDFLARE_AUDIT_TOKEN: auditToken,
    },
    fetchImpl,
  });

  assert.equal(matrix.schemaVersion, 3);
  assert.equal(matrix.readOnly, true);
  assert.deepEqual(matrix.target, { account: "1838…0ec3", zone: "azylgo.pl" });
  assert.equal(matrix.zoneIdentityConsensus, "verified");
  assert.equal(matrix.credentials.api.tokenType, "account_owned");
  assert.equal(matrix.credentials.audit.tokenType, "user_owned");
  assert.deepEqual(matrix.credentials.api.policy, {
    exactAccount: true,
    accountApiTokensWrite: true,
    accountSettingsWrite: true,
  });
  assert.equal(matrix.credentials.audit.capabilities.accountTokenCollectionRead, "granted");
  assert.equal(matrix.credentials.audit.capabilities.accountTokenPermissionGroupsRead, "granted");
  assert.deepEqual(matrix.credentials.audit.bearerMembership, {
    status: "accepted",
    superAdmin: true,
  });
  for (const capability of [
    "exactWorkerSettingsRead",
    "exactWorkerSecretsRead",
    "exactD1Read",
    "exactEuR2Read",
    "exactZoneDnsRead",
    "emailSendingRead",
    "emailRoutingConfigurationRead",
    "emailRoutingDnsRead",
    "emailRoutingRulesRead",
    "workerDomainsRead",
    "billingSubscriptionsRead",
    "workersAccountSettingsRead",
  ]) {
    assert.equal(matrix.credentials.api.capabilities[capability], "granted", capability);
  }
  assert.equal(matrix.credentials.api.resourceEvidence.workerSettingsNamesAllowlisted, true);
  assert.equal(matrix.credentials.api.resourceEvidence.workerRequiredBindingsPresent, true);
  assert.equal(matrix.credentials.api.resourceEvidence.workerSecretsNamesAllowlisted, true);
  assert.equal(matrix.credentials.api.resourceEvidence.workerRequiredSecretsPresent, true);
  assert.equal(matrix.credentials.api.resourceEvidence.authSendingSubdomainPresent, true);
  assert.equal(matrix.credentials.api.resourceEvidence.apexWorkerDomainPresent, true);
  assert.deepEqual(matrix.credentials.api.planSignals, {
    confidence: "advisory",
    nonFreePaidSubscriptionObserved: true,
    workersUsageModel: "standard",
  });
  assert.ok(requests.filter(({ url }) => (
    url.pathname === "/client/v4/memberships"
  )).every(({ url }) => !url.searchParams.has("status")));
  assert.ok(requests.some(({ token, url }) => token === auditToken
    && url.pathname === `/client/v4/zones/${zoneId}/dns_records`));
  assert.ok(requests.every(({ init }) => (
    init.method === "GET" && init.body === undefined && init.redirect === "error"
  )));
  const r2Request = requests.find(({ url }) => url.pathname.endsWith("/r2/buckets/azylgo-documents"));
  assert.equal(r2Request?.init.headers["cf-r2-jurisdiction"], "eu");

  const output = JSON.stringify(matrix);
  for (const forbidden of [
    apiToken,
    auditToken,
    apiTokenId,
    auditTokenId,
    zoneId,
    TARGET_ACCOUNT_ID,
    TARGET_DATABASE_ID,
    "Private account name",
    "Private token name",
    "Super Administrator",
    "private-dns-value",
    "Private routing rule",
    "private-plan-value",
  ]) {
    assert.doesNotMatch(output, new RegExp(forbidden));
  }
});

test("dual active verify is ambiguous and blocks every type-specific token detail probe", async () => {
  const { fetchImpl, requests } = createCloudflareFetch({ apiVerifyMode: "ambiguous" });
  const matrix = await diagnoseCloudflareOwnership({
    environment: { CLOUDFLARE_API_TOKEN: apiToken },
    fetchImpl,
  });

  assert.equal(matrix.credentials.api.tokenType, "ambiguous");
  assert.equal(matrix.credentials.api.capabilities.tokenActive, "indeterminate");
  assert.equal(matrix.credentials.api.capabilities.tokenDetailsRead, "blocked");
  assert.equal(matrix.credentials.api.policy.accountApiTokensWrite, null);
  assert.equal(requests.some(({ url }) => (
    url.pathname.endsWith(`/tokens/${apiTokenId}`)
    || url.pathname.endsWith(`/tokens/${auditTokenId}`)
  )), false);
});

test("one active verify plus 429 or invalid JSON remains unverified", async () => {
  for (const apiVerifyMode of ["account_other_429", "account_other_invalid_json"]) {
    const { fetchImpl, requests } = createCloudflareFetch({ apiVerifyMode });
    const matrix = await diagnoseCloudflareOwnership({
      environment: { CLOUDFLARE_API_TOKEN: apiToken },
      fetchImpl,
    });
    assert.equal(matrix.credentials.api.tokenType, "unverified");
    assert.equal(matrix.credentials.api.capabilities.tokenActive, "indeterminate");
    assert.equal(matrix.credentials.api.capabilities.tokenDetailsRead, "blocked");
    assert.equal(requests.some(({ url }) => url.pathname.endsWith(`/tokens/${apiTokenId}`)), false);
  }
});

test("403 token details cannot be upgraded by readable collections or permission groups", async () => {
  const { fetchImpl } = createCloudflareFetch({ apiDetailStatus: 403 });
  const matrix = await diagnoseCloudflareOwnership({
    environment: { CLOUDFLARE_API_TOKEN: apiToken },
    fetchImpl,
  });

  assert.equal(matrix.credentials.api.tokenType, "account_owned");
  assert.equal(matrix.credentials.api.capabilities.tokenDetailsRead, "denied");
  assert.equal(matrix.credentials.api.capabilities.tokenCollectionRead, "granted");
  assert.equal(matrix.credentials.api.capabilities.tokenPermissionGroupsRead, "granted");
  assert.deepEqual(matrix.credentials.api.policy, {
    exactAccount: null,
    accountApiTokensWrite: null,
    accountSettingsWrite: null,
  });
});

test("wildcard account policy is not exact write evidence", async () => {
  const { fetchImpl } = createCloudflareFetch({
    wildcardPolicy: true,
  });
  const matrix = await diagnoseCloudflareOwnership({
    environment: { CLOUDFLARE_API_TOKEN: apiToken },
    fetchImpl,
  });

  assert.deepEqual(matrix.credentials.api.policy, {
    exactAccount: false,
    accountApiTokensWrite: false,
    accountSettingsWrite: false,
  });
});

test("policy write proof uses canonical ids and ignores cosmetic inline names", async () => {
  const spoofed = createCloudflareFetch({
    permissionGroups: [
      { id: tokensReadId, name: "Account API Tokens Write" },
      { id: settingsWriteId },
    ],
  });
  const spoofedMatrix = await diagnoseCloudflareOwnership({
    environment: { CLOUDFLARE_API_TOKEN: apiToken },
    fetchImpl: spoofed.fetchImpl,
  });
  assert.equal(spoofedMatrix.credentials.api.policy.accountApiTokensWrite, false);

  const cosmeticMismatch = createCloudflareFetch({
    permissionGroups: [
      { id: tokensWriteId, name: "Cosmetic stale label" },
      { id: settingsWriteId },
    ],
  });
  const matchingMatrix = await diagnoseCloudflareOwnership({
    environment: { CLOUDFLARE_API_TOKEN: apiToken },
    fetchImpl: cosmeticMismatch.fetchImpl,
  });
  assert.equal(matchingMatrix.credentials.api.policy.accountApiTokensWrite, true);

  const denied = createCloudflareFetch({
    denyPermissionGroups: [{ id: tokensWriteId, name: "Cosmetic unrelated label" }],
  });
  const deniedMatrix = await diagnoseCloudflareOwnership({
    environment: { CLOUDFLARE_API_TOKEN: apiToken },
    fetchImpl: denied.fetchImpl,
  });
  assert.equal(deniedMatrix.credentials.api.policy.accountApiTokensWrite, false);
});

test("untrusted canonical permission lookups never prove write access", async () => {
  for (const permissionGroupMode of [
    "duplicate",
    "wrong_scope",
    "denied",
    "indeterminate",
    "bounded",
  ]) {
    const { fetchImpl } = createCloudflareFetch({ permissionGroupMode });
    const matrix = await diagnoseCloudflareOwnership({
      environment: { CLOUDFLARE_API_TOKEN: apiToken },
      fetchImpl,
    });
    assert.equal(
      matrix.credentials.api.policy.accountApiTokensWrite,
      null,
      permissionGroupMode,
    );
    assert.notEqual(
      matrix.credentials.api.capabilities.tokenPermissionGroupsRead,
      "granted",
      permissionGroupMode,
    );
  }
});

test("a user token cannot claim account-token write when the account token surface denies it", async () => {
  const { fetchImpl } = createCloudflareFetch({
    accountPermissionGroupsDeniedForUser: true,
  });
  const matrix = await diagnoseCloudflareOwnership({
    environment: { CLOUDFLARE_AUDIT_TOKEN: auditToken },
    fetchImpl,
  });

  assert.equal(matrix.credentials.audit.tokenType, "user_owned");
  assert.equal(matrix.credentials.audit.capabilities.tokenPermissionGroupsRead, "granted");
  assert.equal(matrix.credentials.audit.capabilities.accountTokenPermissionGroupsRead, "denied");
  assert.equal(matrix.credentials.audit.policy.accountApiTokensWrite, null);
});

test("canonical permission groups are found on page two using total-count pagination", async () => {
  const { fetchImpl, requests } = createCloudflareFetch({
    permissionGroupMode: "second_page",
  });
  const matrix = await diagnoseCloudflareOwnership({
    environment: { CLOUDFLARE_API_TOKEN: apiToken },
    fetchImpl,
  });

  assert.equal(matrix.credentials.api.capabilities.tokenPermissionGroupsRead, "granted");
  assert.equal(matrix.credentials.api.policy.accountApiTokensWrite, true);
  assert.ok(requests.some(({ url }) => (
    url.pathname.endsWith("/tokens/permission_groups")
    && url.searchParams.get("page") === "2"
  )));
});

test("filtered permission-group counts do not inherit the unfiltered total-count bound", async () => {
  const { fetchImpl } = createCloudflareFetch({
    permissionGroupMode: "filtered_total_count",
  });
  const matrix = await diagnoseCloudflareOwnership({
    environment: { CLOUDFLARE_API_TOKEN: apiToken },
    fetchImpl,
  });

  assert.equal(matrix.credentials.api.capabilities.tokenPermissionGroupsRead, "granted");
  assert.equal(matrix.credentials.api.policy.accountApiTokensWrite, true);
});

test("user-owned write is effective only for an accepted Super Administrator bearer", async () => {
  const accepted = createCloudflareFetch();
  const acceptedMatrix = await diagnoseCloudflareOwnership({
    environment: { CLOUDFLARE_AUDIT_TOKEN: auditToken },
    fetchImpl: accepted.fetchImpl,
  });
  assert.deepEqual(acceptedMatrix.credentials.audit.bearerMembership, {
    status: "accepted",
    superAdmin: true,
  });
  assert.equal(acceptedMatrix.credentials.audit.capabilities.exactAccountMembership, "granted");
  assert.equal(acceptedMatrix.credentials.audit.policy.accountApiTokensWrite, true);

  for (const status of ["pending", "rejected", "member", "invited"]) {
    const { fetchImpl } = createCloudflareFetch({ bearerMembershipStatus: status });
    const matrix = await diagnoseCloudflareOwnership({
      environment: { CLOUDFLARE_AUDIT_TOKEN: auditToken },
      fetchImpl,
    });
    assert.notEqual(matrix.credentials.audit.bearerMembership.status, "accepted", status);
    assert.equal(matrix.credentials.audit.bearerMembership.superAdmin, false, status);
    assert.equal(
      matrix.credentials.audit.capabilities.exactAccountMembership,
      "not_confirmed",
      status,
    );
    assert.equal(matrix.credentials.audit.policy.accountApiTokensWrite, null, status);
  }

  const noRole = createCloudflareFetch({ bearerMembershipRoles: [] });
  const noRoleMatrix = await diagnoseCloudflareOwnership({
    environment: { CLOUDFLARE_AUDIT_TOKEN: auditToken },
    fetchImpl: noRole.fetchImpl,
  });
  assert.equal(noRoleMatrix.credentials.audit.bearerMembership.superAdmin, false);
  assert.equal(noRoleMatrix.credentials.audit.policy.accountApiTokensWrite, null);

  const apiDisabled = createCloudflareFetch({ bearerApiAccessEnabled: false });
  const apiDisabledMatrix = await diagnoseCloudflareOwnership({
    environment: { CLOUDFLARE_AUDIT_TOKEN: auditToken },
    fetchImpl: apiDisabled.fetchImpl,
  });
  assert.equal(apiDisabledMatrix.credentials.audit.bearerMembership.superAdmin, false);
  assert.equal(apiDisabledMatrix.credentials.audit.policy.accountApiTokensWrite, null);
  assert.equal(apiDisabledMatrix.credentials.audit.policy.accountSettingsWrite, null);
});

test("unexpected Worker names are safe evidence flags and do not erase successful GET capability", async () => {
  const { fetchImpl } = createCloudflareFetch({ unknownWorkerNames: true });
  const matrix = await diagnoseCloudflareOwnership({
    environment: { CLOUDFLARE_API_TOKEN: apiToken },
    fetchImpl,
  });

  assert.equal(matrix.credentials.api.capabilities.exactWorkerSettingsRead, "granted");
  assert.equal(matrix.credentials.api.capabilities.exactWorkerSecretsRead, "granted");
  assert.equal(matrix.credentials.api.resourceEvidence.workerSettingsNamesAllowlisted, false);
  assert.equal(matrix.credentials.api.resourceEvidence.workerSecretsNamesAllowlisted, false);
  assert.doesNotMatch(JSON.stringify(matrix), /PRIVATE_UNKNOWN/);
});

test("bearer membership pagination stops at its bound and withholds authority", async () => {
  const { fetchImpl, requests } = createCloudflareFetch({ membershipsTotalPages: 21 });
  const matrix = await diagnoseCloudflareOwnership({
    environment: { CLOUDFLARE_AUDIT_TOKEN: auditToken },
    fetchImpl,
  });

  assert.equal(matrix.credentials.audit.capabilities.membershipCollectionRead, "bounded_limit");
  assert.deepEqual(matrix.credentials.audit.bearerMembership, {
    status: null,
    superAdmin: null,
  });
  assert.equal(
    requests.filter(({ url }) => url.pathname === "/client/v4/memberships").length,
    1,
  );
  assert.equal(matrix.credentials.audit.policy.accountApiTokensWrite, null);
});

test("workflow exposes only the compact safe marker from a main-only GET diagnostic", async () => {
  const [workflow, source] = await Promise.all([
    readFile(
      new URL("../.github/workflows/diagnose-cloudflare-ownership.yml", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../scripts/diagnose-cloudflare-ownership.mjs", import.meta.url), "utf8"),
  ]);

  assert.match(workflow, /^name: Diagnose Cloudflare ownership$/m);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /permissions:\s*\n\s+contents: read/);
  assert.match(workflow, /if: github\.ref != 'refs\/heads\/main'/);
  assert.match(workflow, /uses: actions\/checkout@v6\s*\n\s+with:\s*\n\s+ref: main/);
  assert.match(workflow, /CLOUDFLARE_API_TOKEN: \$\{\{ secrets\.CLOUDFLARE_API_TOKEN \}\}/);
  assert.match(workflow, /CLOUDFLARE_AUDIT_TOKEN: \$\{\{ secrets\.CLOUDFLARE_AUDIT_TOKEN \}\}/);
  assert.match(workflow, /run: node scripts\/diagnose-cloudflare-ownership\.mjs/);
  assert.doesNotMatch(workflow, /wrangler|curl|npm (?:ci|install)|upload-artifact|schedule:/i);
  assert.doesNotMatch(source, /method:\s*"(?:POST|PUT|PATCH|DELETE)"/);
  assert.doesNotMatch(source, /response\.(?:text|arrayBuffer)\(/);
  assert.match(source, /method: "GET"/);
  assert.match(source, /CLOUDFLARE_OWNERSHIP_DIAGNOSTIC=\$\{JSON\.stringify\(matrix\)\}/);
  assert.doesNotMatch(source, /viachaslaupanasiuk95@gmail\.com/i);
});
