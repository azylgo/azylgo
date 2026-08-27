#!/usr/bin/env node

import { pathToFileURL } from "node:url";

export const CLOUDFLARE_API_ROOT = "https://api.cloudflare.com/client/v4";
export const TARGET_ACCOUNT_ID = "1838cabc3da8f0c0a3cc1df697d60ec3";
export const TARGET_DATABASE_ID = "8461e55b-993f-4800-b973-d34a3bf7979e";
export const TARGET_ZONE_NAME = "azylgo.pl";

const TARGET_DATABASE_NAME = "azylgo-portal";
const TARGET_R2_BUCKET_NAME = "azylgo-documents";
const TARGET_WORKER_NAME = "azylgo";
const TARGET_EMAIL_SUBDOMAIN = "auth.azylgo.pl";
const MAX_PAGES = 20;
const IDENTIFIER_PATTERN = /^[a-f0-9]{32}$/i;
const TOKEN_PATTERN = /^[A-Za-z0-9._~+/=-]{8,4096}$/;
const SUPER_ADMIN_ROLE_NAMES = new Set([
  "Super Administrator",
  "Super Administrator - All Privileges",
]);
const ACCOUNT_API_TOKENS_WRITE = "Account API Tokens Write";
const ACCOUNT_SETTINGS_WRITE = "Account Settings Write";
const ACCOUNT_PERMISSION_SCOPE = "com.cloudflare.api.account";
const REQUIRED_POLICY_PERMISSION_NAMES = Object.freeze([
  ACCOUNT_API_TOKENS_WRITE,
  ACCOUNT_SETTINGS_WRITE,
]);
const REQUIRED_WORKER_BINDING_NAMES = new Set([
  "AI",
  "AUTH_EMAIL",
  "BUCKET",
  "DB",
  "INTAKE_PII_KEY_CURRENT",
  "INTAKE_PII_KEY_ID",
]);
const ALLOWED_WORKER_BINDING_NAMES = new Set([
  ...REQUIRED_WORKER_BINDING_NAMES,
  "APPLE_CLIENT_ID",
  "APPLE_CLIENT_SECRET",
  "ASSETS",
  "AUTH_EMAIL_FROM",
  "AUTH_EMAIL_FROM_NAME",
  "AZYLGO_ADMIN_UI_ENABLED",
  "AZYLGO_BUILD_SHA",
  "AZYLGO_DOCUMENT_UPLOAD_MODE",
  "AZYLGO_INTAKE_R1_ENABLED",
  "AZYLGO_LIFE_TO_LAW_ENABLED",
  "AZYLGO_POST_REVIEW_UNLOCK_ENABLED",
  "AZYLGO_RELEASE_SMOKE_SECRET",
  "AZYLGO_REVIEW_UI_ENABLED",
  "AZYLGO_V118_ENABLED",
  "BETTER_AUTH_SECRET",
  "BREVO_API_KEY",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "IMAGES",
  "INTAKE_PII_KEY_PREVIOUS",
  "INTAKE_PII_PREVIOUS_KEY_ID",
]);
const REQUIRED_WORKER_SECRET_NAMES = new Set([
  "APPLE_CLIENT_ID",
  "APPLE_CLIENT_SECRET",
  "AZYLGO_RELEASE_SMOKE_SECRET",
  "BETTER_AUTH_SECRET",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
]);
const ALLOWED_WORKER_SECRET_NAMES = new Set([
  ...REQUIRED_WORKER_SECRET_NAMES,
  "AUTH_EMAIL_FROM",
  "AUTH_EMAIL_FROM_NAME",
  "BREVO_API_KEY",
]);
const CREDENTIALS = Object.freeze([
  { key: "api", environmentName: "CLOUDFLARE_API_TOKEN" },
  { key: "audit", environmentName: "CLOUDFLARE_AUDIT_TOKEN" },
]);
const CAPABILITY_KEYS = Object.freeze([
  "tokenActive",
  "tokenDetailsRead",
  "tokenCollectionRead",
  "tokenPermissionGroupsRead",
  "accountTokenCollectionRead",
  "accountTokenPermissionGroupsRead",
  "exactAccountRead",
  "membershipCollectionRead",
  "exactAccountMembership",
  "exactZoneIdentityRead",
  "exactZoneDnsRead",
  "exactWorkerSettingsRead",
  "exactWorkerSecretsRead",
  "exactD1Read",
  "exactEuR2Read",
  "emailSendingRead",
  "emailRoutingConfigurationRead",
  "emailRoutingDnsRead",
  "emailRoutingRulesRead",
  "workerDomainsRead",
  "billingSubscriptionsRead",
  "workersAccountSettingsRead",
]);

function emptyCapabilities(state) {
  return Object.fromEntries(CAPABILITY_KEYS.map((key) => [key, state]));
}

function emptyCredential(configured, state) {
  return {
    configured,
    tokenType: configured ? "unverified" : "not_configured",
    capabilities: emptyCapabilities(state),
    policy: {
      exactAccount: null,
      accountApiTokensWrite: null,
      accountSettingsWrite: null,
    },
    bearerMembership: { status: null, superAdmin: null },
    resourceEvidence: {
      workerSettingsNamesAllowlisted: null,
      workerRequiredBindingsPresent: null,
      workerSecretsNamesAllowlisted: null,
      workerRequiredSecretsPresent: null,
      authSendingSubdomainPresent: null,
      apexWorkerDomainPresent: null,
    },
    planSignals: {
      confidence: "advisory",
      nonFreePaidSubscriptionObserved: null,
      workersUsageModel: null,
    },
  };
}

function safeToken(value) {
  const token = String(value || "");
  if (
    token !== token.trim()
    || !TOKEN_PATTERN.test(token)
    || /[\r\n\0]/.test(token)
  ) {
    return "";
  }
  return token;
}

async function readCloudflareResult({
  fetchImpl,
  token,
  path,
  extraHeaders = {},
  typeProbe = false,
}) {
  let response;
  try {
    response = await fetchImpl(`${CLOUDFLARE_API_ROOT}${path}`, {
      method: "GET",
      headers: {
        ...extraHeaders,
        accept: "application/json",
        authorization: `Bearer ${token}`,
      },
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return { state: "indeterminate" };
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    return { state: "indeterminate" };
  }
  if (typeProbe && [400, 401, 403].includes(response.status)) {
    return { state: "type_mismatch" };
  }
  if (response.status === 401 || response.status === 403) return { state: "denied" };
  if (!response.ok || payload?.success !== true || !("result" in payload)) {
    return { state: "indeterminate" };
  }
  return {
    state: "granted",
    result: payload.result,
    resultInfo: payload.result_info,
  };
}

function paginatedPath(basePath, page, perPage) {
  const url = new URL(basePath, "https://diagnostic.invalid");
  url.searchParams.set("page", String(page));
  url.searchParams.set("per_page", String(perPage));
  return `${url.pathname}${url.search}`;
}

async function readPaginatedCollection({
  fetchImpl,
  token,
  basePath,
  perPage = 50,
  maxPages = MAX_PAGES,
}) {
  const items = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const probe = await readCloudflareResult({
      fetchImpl,
      token,
      path: paginatedPath(basePath, page, perPage),
    });
    if (probe.state !== "granted") return { state: probe.state };
    if (!Array.isArray(probe.result)) return { state: "indeterminate" };
    items.push(...probe.result);

    const rawTotalPages = probe.resultInfo?.total_pages;
    const rawTotalCount = probe.resultInfo?.total_count;
    const rawCount = probe.resultInfo?.count;
    const rawPerPage = probe.resultInfo?.per_page;
    const totalPagesValue = rawTotalPages == null ? Number.NaN : Number(rawTotalPages);
    const totalCountValue = rawTotalCount == null ? Number.NaN : Number(rawTotalCount);
    const countValue = rawCount == null ? Number.NaN : Number(rawCount);
    const perPageValue = rawPerPage == null ? Number.NaN : Number(rawPerPage);
    let totalPages = Number.isInteger(totalPagesValue) && totalPagesValue >= 0
      ? totalPagesValue
      : null;
    if (totalPages != null) {
      if (totalPages === 0 && items.length > 0) return { state: "indeterminate" };
      if (totalPages > maxPages) return { state: "bounded_limit" };
      if (page >= totalPages) return { state: "granted", result: items };
      continue;
    }
    if (Number.isInteger(countValue) && countValue >= 0 && countValue !== probe.result.length) {
      return { state: "indeterminate" };
    }
    const effectivePerPage = Number.isInteger(perPageValue) && perPageValue > 0
      ? perPageValue
      : perPage;
    if (probe.result.length < effectivePerPage) return { state: "granted", result: items };
    if (Number.isInteger(totalCountValue) && totalCountValue >= 0) {
      totalPages = Math.ceil(totalCountValue / effectivePerPage);
      if (totalPages > maxPages) return { state: "bounded_limit" };
      if (page >= totalPages) return { state: "granted", result: items };
    }
  }
  return { state: "bounded_limit" };
}

function collectionState(probe) {
  if (probe.state !== "granted") return probe.state;
  return Array.isArray(probe.result) ? "granted" : "indeterminate";
}

function objectState(probe) {
  if (probe.state !== "granted") return probe.state;
  return probe.result && typeof probe.result === "object" && !Array.isArray(probe.result)
    ? "granted"
    : "indeterminate";
}

function exactAccountState(probe) {
  if (probe.state !== "granted") return probe.state;
  return String(probe.result?.id || "").toLowerCase() === TARGET_ACCOUNT_ID
    ? "granted"
    : "not_confirmed";
}

function exactMembershipState(probe) {
  if (probe.state !== "granted") return probe.state;
  if (!Array.isArray(probe.result)) return "indeterminate";
  return probe.result.some((membership) => (
    String(membership?.account?.id || "").toLowerCase() === TARGET_ACCOUNT_ID
    && membership?.status === "accepted"
  )) ? "granted" : "not_confirmed";
}

function bearerMembershipEvidence(probe) {
  if (probe.state !== "granted" || !Array.isArray(probe.result)) {
    return { status: null, superAdmin: null };
  }
  const matches = probe.result.filter((membership) => (
    String(membership?.account?.id || "").toLowerCase() === TARGET_ACCOUNT_ID
  ));
  if (matches.length === 0) return { status: "not_present", superAdmin: false };
  if (matches.length !== 1) return { status: "ambiguous", superAdmin: null };
  const status = ["accepted", "pending", "rejected"].includes(matches[0]?.status)
    ? matches[0].status
    : "unknown";
  if (status !== "accepted") return { status, superAdmin: false };
  if (matches[0]?.api_access_enabled === false) return { status, superAdmin: false };
  if (!Array.isArray(matches[0]?.roles)) return { status, superAdmin: null };
  return {
    status,
    superAdmin: matches[0].roles.some((role) => (
      SUPER_ADMIN_ROLE_NAMES.has(String(role || "").trim())
    )),
  };
}

function exactZoneIdentity(probe) {
  if (probe.state !== "granted") return { state: probe.state };
  if (!Array.isArray(probe.result)) return { state: "indeterminate" };
  const exact = probe.result.filter((zone) => (
    String(zone?.name || "").trim().toLowerCase() === TARGET_ZONE_NAME
    && zone?.status === "active"
    && String(zone?.account?.id || "").toLowerCase() === TARGET_ACCOUNT_ID
    && IDENTIFIER_PATTERN.test(String(zone?.id || ""))
  ));
  if (exact.length === 0) return { state: "not_confirmed" };
  if (exact.length !== 1) return { state: "indeterminate" };
  return { state: "granted", zoneId: String(exact[0].id).toLowerCase() };
}

function activeVerify(probe) {
  if (
    probe.state === "granted"
    && probe.result?.status === "active"
    && IDENTIFIER_PATTERN.test(String(probe.result?.id || ""))
  ) {
    return { active: true, tokenId: String(probe.result.id).toLowerCase() };
  }
  return { active: false };
}

function failedVerifyState(accountVerify, userVerify) {
  const states = [accountVerify.state, userVerify.state];
  if (states.every((state) => state === "type_mismatch")) return "not_confirmed";
  if (states.includes("indeterminate")) return "indeterminate";
  return "not_confirmed";
}

function resourceScope(resources) {
  const exactKey = `com.cloudflare.api.account.${TARGET_ACCOUNT_ID}`;
  let exact = false;
  let wildcard = false;
  const visit = (value, parentKey = "") => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    for (const [rawKey, child] of Object.entries(value)) {
      const key = String(rawKey).trim().toLowerCase();
      if (key === exactKey) exact = true;
      if (key === "com.cloudflare.api.account.*") wildcard = true;
      if (parentKey === "com.cloudflare.api.account" && key === TARGET_ACCOUNT_ID) exact = true;
      if (parentKey === "com.cloudflare.api.account" && key === "*") wildcard = true;
      visit(child, key);
    }
  };
  visit(resources);
  return { exact, wildcard };
}

function permissionGroupLookupPath(collectionPath, permissionName) {
  const query = new URLSearchParams({
    name: permissionName,
    scope: ACCOUNT_PERMISSION_SCOPE,
  });
  return `${collectionPath}/permission_groups?${query}`;
}

async function readCanonicalPermissionGroups({ fetchImpl, token, collectionPath }) {
  const entries = await Promise.all(REQUIRED_POLICY_PERMISSION_NAMES.map(async (name) => {
    const probe = await readPaginatedCollection({
      fetchImpl,
      token,
      basePath: permissionGroupLookupPath(collectionPath, name),
    });
    return [name, probe];
  }));
  return Object.fromEntries(entries);
}

function canonicalPermissionGroup(probe, expectedName) {
  if (probe?.state !== "granted") return { state: probe?.state || "indeterminate" };
  if (!Array.isArray(probe.result)) return { state: "indeterminate" };
  const matches = probe.result.filter((group) => (
    String(group?.name || "").trim() === expectedName
    && IDENTIFIER_PATTERN.test(String(group?.id || "").trim())
    && Array.isArray(group?.scopes)
    && group.scopes.includes(ACCOUNT_PERMISSION_SCOPE)
  ));
  if (matches.length !== 1) return { state: "not_confirmed" };
  return {
    state: "granted",
    id: String(matches[0].id).trim().toLowerCase(),
  };
}

function canonicalPermissionEvidence(probes) {
  return Object.fromEntries(REQUIRED_POLICY_PERMISSION_NAMES.map((name) => (
    [name, canonicalPermissionGroup(probes?.[name], name)]
  )));
}

function canonicalPermissionGroupsState(evidence) {
  const states = REQUIRED_POLICY_PERMISSION_NAMES.map((name) => evidence[name].state);
  return states.every((state) => state === "granted") ? "granted" : states[0] === "granted"
    ? states[1]
    : states[0];
}

function tokenPolicyEvidence({
  detailProbe,
  permissionGroupProbes,
  tokenId,
  accountTokenSurfaceConfirmed,
}) {
  const unavailablePolicy = {
    exactAccount: null,
    accountApiTokensWrite: null,
    accountSettingsWrite: null,
  };
  if (detailProbe.state !== "granted") {
    return { detailState: detailProbe.state, policy: unavailablePolicy };
  }
  if (
    String(detailProbe.result?.id || "").toLowerCase() !== tokenId
    || detailProbe.result?.status !== "active"
    || !Array.isArray(detailProbe.result?.policies)
  ) {
    return { detailState: "not_confirmed", policy: unavailablePolicy };
  }
  const canonicalPermissions = canonicalPermissionEvidence(permissionGroupProbes);
  const evaluated = detailProbe.result.policies.map((policy) => {
    const groups = Array.isArray(policy?.permission_groups) ? policy.permission_groups : [];
    const permissionGroupIds = new Set();
    let invalidPermissionGroup = false;
    for (const group of groups) {
      const id = String(group?.id || "").trim().toLowerCase();
      if (IDENTIFIER_PATTERN.test(id)) permissionGroupIds.add(id);
      else invalidPermissionGroup = true;
    }
    return {
      effect: policy?.effect,
      permissionGroupIds,
      invalidPermissionGroup,
      scope: resourceScope(policy?.resources),
    };
  });
  const permissionFlag = (permissionName, { requireAccountTokenSurface = false } = {}) => {
    const canonical = canonicalPermissions[permissionName];
    if (canonical.state !== "granted") return null;
    if (requireAccountTokenSurface && !accountTokenSurfaceConfirmed) return null;
    const exactAllow = evaluated.some((policy) => (
      policy.effect === "allow"
      && policy.scope.exact
      && policy.permissionGroupIds.has(canonical.id)
    ));
    const coveringDeny = evaluated.some((policy) => (
      policy.effect === "deny"
      && (policy.scope.exact || policy.scope.wildcard)
      && (policy.permissionGroupIds.has(canonical.id) || policy.invalidPermissionGroup)
    ));
    return exactAllow && !coveringDeny;
  };
  return {
    detailState: "granted",
    policy: {
      exactAccount: evaluated.some((policy) => policy.effect === "allow" && policy.scope.exact),
      accountApiTokensWrite: permissionFlag(ACCOUNT_API_TOKENS_WRITE, {
        requireAccountTokenSurface: true,
      }),
      accountSettingsWrite: permissionFlag(ACCOUNT_SETTINGS_WRITE),
    },
  };
}

async function diagnoseToken({ fetchImpl, token }) {
  const accountTokensPath = `/accounts/${TARGET_ACCOUNT_ID}/tokens`;
  const [accountVerifyProbe, userVerifyProbe] = await Promise.all([
    readCloudflareResult({
      fetchImpl,
      token,
      path: `${accountTokensPath}/verify`,
      typeProbe: true,
    }),
    readCloudflareResult({
      fetchImpl,
      token,
      path: "/user/tokens/verify",
      typeProbe: true,
    }),
  ]);
  const accountVerify = activeVerify(accountVerifyProbe);
  const userVerify = activeVerify(userVerifyProbe);
  if (accountVerify.active && userVerify.active) {
    return {
      tokenType: "ambiguous",
      tokenActive: "indeterminate",
      tokenDetailsRead: "blocked",
      tokenCollectionRead: "blocked",
      tokenPermissionGroupsRead: "blocked",
      accountTokenCollectionRead: "blocked",
      accountTokenPermissionGroupsRead: "blocked",
      policy: {
        exactAccount: null,
        accountApiTokensWrite: null,
        accountSettingsWrite: null,
      },
    };
  }
  const accountTypeConfirmed = accountVerify.active
    && userVerifyProbe.state === "type_mismatch";
  const userTypeConfirmed = userVerify.active
    && accountVerifyProbe.state === "type_mismatch";
  if (!accountTypeConfirmed && !userTypeConfirmed) {
    return {
      tokenType: "unverified",
      tokenActive: accountVerify.active || userVerify.active
        ? "indeterminate"
        : failedVerifyState(accountVerifyProbe, userVerifyProbe),
      tokenDetailsRead: "blocked",
      tokenCollectionRead: "blocked",
      tokenPermissionGroupsRead: "blocked",
      accountTokenCollectionRead: "blocked",
      accountTokenPermissionGroupsRead: "blocked",
      policy: {
        exactAccount: null,
        accountApiTokensWrite: null,
        accountSettingsWrite: null,
      },
    };
  }

  const accountOwned = accountTypeConfirmed;
  const tokenType = accountOwned ? "account_owned" : "user_owned";
  const tokenId = accountOwned ? accountVerify.tokenId : userVerify.tokenId;
  const collectionPath = accountOwned ? accountTokensPath : "/user/tokens";
  const [detailProbe, collectionProbe, permissionGroupProbes] = await Promise.all([
    readCloudflareResult({
      fetchImpl,
      token,
      path: `${collectionPath}/${encodeURIComponent(tokenId)}`,
    }),
    readCloudflareResult({
      fetchImpl,
      token,
      path: `${collectionPath}?page=1&per_page=5`,
    }),
    readCanonicalPermissionGroups({
      fetchImpl,
      token,
      collectionPath,
    }),
  ]);
  let accountCollectionProbe = collectionProbe;
  let accountPermissionGroupProbes = permissionGroupProbes;
  if (!accountOwned) {
    [accountCollectionProbe, accountPermissionGroupProbes] = await Promise.all([
      readCloudflareResult({
        fetchImpl,
        token,
        path: `${accountTokensPath}?page=1&per_page=5`,
      }),
      readCanonicalPermissionGroups({
        fetchImpl,
        token,
        collectionPath: accountTokensPath,
      }),
    ]);
  }
  const permissionGroups = canonicalPermissionEvidence(permissionGroupProbes);
  const accountPermissionGroups = canonicalPermissionEvidence(accountPermissionGroupProbes);
  const accountTokenSurfaceConfirmed = collectionState(accountCollectionProbe) === "granted"
    && canonicalPermissionGroupsState(accountPermissionGroups) === "granted";
  const policyEvidence = tokenPolicyEvidence({
    detailProbe,
    permissionGroupProbes,
    tokenId,
    accountTokenSurfaceConfirmed,
  });
  return {
    tokenType,
    tokenActive: "granted",
    tokenDetailsRead: policyEvidence.detailState,
    tokenCollectionRead: collectionState(collectionProbe),
    tokenPermissionGroupsRead: canonicalPermissionGroupsState(permissionGroups),
    accountTokenCollectionRead: collectionState(accountCollectionProbe),
    accountTokenPermissionGroupsRead: canonicalPermissionGroupsState(accountPermissionGroups),
    policy: policyEvidence.policy,
  };
}

function namedCollectionEvidence(probe, allowedNames, requiredNames, nameFromItem) {
  if (probe.state !== "granted") {
    return { state: probe.state, namesAllowlisted: null, requiredPresent: null };
  }
  if (!Array.isArray(probe.result)) {
    return { state: "indeterminate", namesAllowlisted: null, requiredPresent: null };
  }
  const names = probe.result.map(nameFromItem);
  const validNames = names.every((name) => typeof name === "string" && name.length > 0);
  const unique = new Set(names);
  const namesAllowlisted = validNames
    && unique.size === names.length
    && names.every((name) => allowedNames.has(name));
  const requiredPresent = [...requiredNames].every((name) => unique.has(name));
  return {
    state: "granted",
    namesAllowlisted,
    requiredPresent,
  };
}

function workerSettingsEvidence(probe) {
  if (probe.state !== "granted") {
    return { state: probe.state, namesAllowlisted: null, requiredPresent: null };
  }
  if (!probe.result || typeof probe.result !== "object" || !Array.isArray(probe.result.bindings)) {
    return { state: "indeterminate", namesAllowlisted: null, requiredPresent: null };
  }
  return namedCollectionEvidence(
    { state: "granted", result: probe.result.bindings },
    ALLOWED_WORKER_BINDING_NAMES,
    REQUIRED_WORKER_BINDING_NAMES,
    (binding) => String(binding?.name || binding?.binding || "").trim(),
  );
}

function d1State(probe) {
  if (probe.state !== "granted") return probe.state;
  return (
    String(probe.result?.uuid || "").toLowerCase() === TARGET_DATABASE_ID
    && String(probe.result?.name || "") === TARGET_DATABASE_NAME
  ) ? "granted" : "not_confirmed";
}

function r2State(probe) {
  if (probe.state !== "granted") return probe.state;
  return (
    String(probe.result?.name || "") === TARGET_R2_BUCKET_NAME
    && (
      probe.result?.jurisdiction == null
      || String(probe.result.jurisdiction).toLowerCase() === "eu"
    )
  ) ? "granted" : "not_confirmed";
}

function subscriptionSignal(probe) {
  if (probe.state !== "granted" || !Array.isArray(probe.result)) return null;
  return probe.result.some((subscription) => {
    const plan = String(subscription?.rate_plan?.id || "").trim().toLowerCase();
    return subscription?.state === "Paid"
      && plan !== ""
      && plan !== "free"
      && plan !== "partners_free";
  });
}

function workersUsageModelSignal(probe) {
  if (objectState(probe) !== "granted") return null;
  const model = String(probe.result?.default_usage_model || "").trim().toLowerCase();
  if (model === "standard" || model === "bundled") return model;
  return model ? "other" : null;
}

function targetSummary() {
  return {
    account: `${TARGET_ACCOUNT_ID.slice(0, 4)}…${TARGET_ACCOUNT_ID.slice(-4)}`,
    zone: TARGET_ZONE_NAME,
  };
}

async function diagnoseCredential({ fetchImpl, token }) {
  const accountPath = `/accounts/${TARGET_ACCOUNT_ID}`;
  const workerPath = `${accountPath}/workers/scripts/${TARGET_WORKER_NAME}`;
  const zoneQuery = new URLSearchParams({
    name: TARGET_ZONE_NAME,
    status: "active",
    "account.id": TARGET_ACCOUNT_ID,
    match: "all",
    page: "1",
    per_page: "50",
  });
  const [
    tokenEvidence,
    accountProbe,
    membershipsProbe,
    zoneProbe,
    workerSettingsProbe,
    workerSecretsProbe,
    d1Probe,
    r2Probe,
    subscriptionsProbe,
    workersAccountSettingsProbe,
  ] = await Promise.all([
    diagnoseToken({ fetchImpl, token }),
    readCloudflareResult({ fetchImpl, token, path: accountPath }),
    readPaginatedCollection({
      fetchImpl,
      token,
      basePath: "/memberships",
    }),
    readCloudflareResult({ fetchImpl, token, path: `/zones?${zoneQuery}` }),
    readCloudflareResult({ fetchImpl, token, path: `${workerPath}/settings` }),
    readCloudflareResult({ fetchImpl, token, path: `${workerPath}/secrets` }),
    readCloudflareResult({
      fetchImpl,
      token,
      path: `${accountPath}/d1/database/${TARGET_DATABASE_ID}`,
    }),
    readCloudflareResult({
      fetchImpl,
      token,
      path: `${accountPath}/r2/buckets/${TARGET_R2_BUCKET_NAME}`,
      extraHeaders: { "cf-r2-jurisdiction": "eu" },
    }),
    readCloudflareResult({ fetchImpl, token, path: `${accountPath}/subscriptions` }),
    readCloudflareResult({
      fetchImpl,
      token,
      path: `${accountPath}/workers/account-settings`,
    }),
  ]);
  const zoneIdentity = exactZoneIdentity(zoneProbe);
  const bearerMembership = bearerMembershipEvidence(membershipsProbe);
  const effectivePolicy = { ...tokenEvidence.policy };
  if (
    tokenEvidence.tokenType === "user_owned"
    && bearerMembership.superAdmin !== true
  ) {
    effectivePolicy.accountApiTokensWrite = null;
    effectivePolicy.accountSettingsWrite = null;
  }
  const workerSettings = workerSettingsEvidence(workerSettingsProbe);
  const workerSecrets = namedCollectionEvidence(
    workerSecretsProbe,
    ALLOWED_WORKER_SECRET_NAMES,
    REQUIRED_WORKER_SECRET_NAMES,
    (secret) => String(secret?.name || "").trim(),
  );
  return {
    matrix: {
      configured: true,
      tokenType: tokenEvidence.tokenType,
      capabilities: {
        ...emptyCapabilities("blocked"),
        tokenActive: tokenEvidence.tokenActive,
        tokenDetailsRead: tokenEvidence.tokenDetailsRead,
        tokenCollectionRead: tokenEvidence.tokenCollectionRead,
        tokenPermissionGroupsRead: tokenEvidence.tokenPermissionGroupsRead,
        accountTokenCollectionRead: tokenEvidence.accountTokenCollectionRead,
        accountTokenPermissionGroupsRead: tokenEvidence.accountTokenPermissionGroupsRead,
        exactAccountRead: exactAccountState(accountProbe),
        membershipCollectionRead: collectionState(membershipsProbe),
        exactAccountMembership: exactMembershipState(membershipsProbe),
        exactZoneIdentityRead: zoneIdentity.state,
        exactWorkerSettingsRead: workerSettings.state,
        exactWorkerSecretsRead: workerSecrets.state,
        exactD1Read: d1State(d1Probe),
        exactEuR2Read: r2State(r2Probe),
        billingSubscriptionsRead: collectionState(subscriptionsProbe),
        workersAccountSettingsRead: objectState(workersAccountSettingsProbe),
      },
      policy: effectivePolicy,
      bearerMembership,
      resourceEvidence: {
        workerSettingsNamesAllowlisted: workerSettings.namesAllowlisted,
        workerRequiredBindingsPresent: workerSettings.requiredPresent,
        workerSecretsNamesAllowlisted: workerSecrets.namesAllowlisted,
        workerRequiredSecretsPresent: workerSecrets.requiredPresent,
        authSendingSubdomainPresent: null,
        apexWorkerDomainPresent: null,
      },
      planSignals: {
        confidence: "advisory",
        nonFreePaidSubscriptionObserved: subscriptionSignal(subscriptionsProbe),
        workersUsageModel: workersUsageModelSignal(workersAccountSettingsProbe),
      },
    },
    private: { token, zoneId: zoneIdentity.zoneId },
  };
}

function exactDomainCollectionState(probe, zoneId) {
  if (probe.state !== "granted") return probe.state;
  if (!Array.isArray(probe.result)) return "indeterminate";
  const foreign = probe.result.some((domain) => (
    (domain?.zone_id != null && String(domain.zone_id).toLowerCase() !== zoneId)
    || (domain?.zone_name != null
      && String(domain.zone_name).trim().toLowerCase() !== TARGET_ZONE_NAME)
    || (domain?.hostname != null
      && String(domain.hostname).trim().toLowerCase() !== TARGET_ZONE_NAME)
  ));
  return foreign ? "not_confirmed" : "granted";
}

async function diagnoseZoneResources({ fetchImpl, token, zoneId }) {
  const zonePath = `/zones/${encodeURIComponent(zoneId)}`;
  const dnsQuery = new URLSearchParams({ name: TARGET_ZONE_NAME, page: "1", per_page: "5" });
  const routingDnsQuery = new URLSearchParams({ subdomain: "smoke.auth.azylgo.pl" });
  const domainQuery = new URLSearchParams({
    hostname: TARGET_ZONE_NAME,
    zone_id: zoneId,
    zone_name: TARGET_ZONE_NAME,
  });
  const [dns, sending, routing, routingDns, routingRules, workerDomains] = await Promise.all([
    readCloudflareResult({
      fetchImpl,
      token,
      path: `${zonePath}/dns_records?${dnsQuery}`,
    }),
    readCloudflareResult({
      fetchImpl,
      token,
      path: `${zonePath}/email/sending/subdomains`,
    }),
    readCloudflareResult({
      fetchImpl,
      token,
      path: `${zonePath}/email/routing`,
    }),
    readCloudflareResult({
      fetchImpl,
      token,
      path: `${zonePath}/email/routing/dns?${routingDnsQuery}`,
    }),
    readCloudflareResult({
      fetchImpl,
      token,
      path: `${zonePath}/email/routing/rules`,
    }),
    readCloudflareResult({
      fetchImpl,
      token,
      path: `/accounts/${TARGET_ACCOUNT_ID}/workers/domains?${domainQuery}`,
    }),
  ]);
  const sendingState = collectionState(sending);
  const domainsState = exactDomainCollectionState(workerDomains, zoneId);
  return {
    capabilities: {
      exactZoneDnsRead: collectionState(dns),
      emailSendingRead: sendingState,
      emailRoutingConfigurationRead: objectState(routing),
      emailRoutingDnsRead: objectState(routingDns),
      emailRoutingRulesRead: collectionState(routingRules),
      workerDomainsRead: domainsState,
    },
    resourceEvidence: {
      authSendingSubdomainPresent: sendingState === "granted"
        ? sending.result.some((item) => (
          [item?.name, item?.subdomain, item?.hostname].some((value) => (
            String(value || "").trim().toLowerCase() === TARGET_EMAIL_SUBDOMAIN
          ))
        ))
        : null,
      apexWorkerDomainPresent: domainsState === "granted"
        ? workerDomains.result.some((domain) => (
          String(domain?.hostname || "").trim().toLowerCase() === TARGET_ZONE_NAME
        ))
        : null,
    },
  };
}

export async function diagnoseCloudflareOwnership({
  environment = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const privateResults = {};
  const credentials = {};

  await Promise.all(CREDENTIALS.map(async ({ key, environmentName }) => {
    const rawToken = String(environment?.[environmentName] || "");
    if (!rawToken) {
      credentials[key] = emptyCredential(false, "not_configured");
      return;
    }
    const token = safeToken(rawToken);
    if (!token) {
      credentials[key] = emptyCredential(true, "invalid_configuration");
      return;
    }
    const result = await diagnoseCredential({
      fetchImpl,
      token,
    });
    privateResults[key] = result.private;
    credentials[key] = result.matrix;
  }));

  const discoveredZoneIds = [...new Set(
    Object.values(privateResults).map((result) => result.zoneId).filter(Boolean),
  )];
  let zoneIdentityConsensus = "unavailable";
  if (discoveredZoneIds.length === 1) zoneIdentityConsensus = "verified";
  if (discoveredZoneIds.length > 1) zoneIdentityConsensus = "conflict";

  if (zoneIdentityConsensus === "verified") {
    const zoneId = discoveredZoneIds[0];
    await Promise.all(Object.entries(privateResults).map(async ([key, result]) => {
      const zone = await diagnoseZoneResources({
        fetchImpl,
        token: result.token,
        zoneId,
      });
      Object.assign(credentials[key].capabilities, zone.capabilities);
      Object.assign(credentials[key].resourceEvidence, zone.resourceEvidence);
    }));
  }

  return {
    schemaVersion: 3,
    kind: "azylgo-cloudflare-ownership-capability-matrix",
    readOnly: true,
    target: targetSummary(),
    zoneIdentityConsensus,
    credentials,
  };
}

export async function main() {
  const matrix = await diagnoseCloudflareOwnership();
  console.log(`CLOUDFLARE_OWNERSHIP_DIAGNOSTIC=${JSON.stringify(matrix)}`);
  const ambiguousToken = Object.values(matrix.credentials).some(
    (credential) => credential.tokenType === "ambiguous",
  );
  if (matrix.zoneIdentityConsensus === "conflict" || ambiguousToken) process.exitCode = 1;
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main().catch(() => {
    console.error("Cloudflare ownership diagnostics failed safely.");
    process.exitCode = 1;
  });
}
