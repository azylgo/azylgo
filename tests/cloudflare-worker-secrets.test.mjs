import assert from "node:assert/strict";
import test from "node:test";
import {
  ensureCloudflareWorkerSecrets,
  safeCloudflareFailure,
} from "../scripts/ensure-cloudflare-worker-secrets.mjs";

const accountId = "a".repeat(32);
const workerName = "azylgo";
const token = "scoped-deploy-token-value";
const releaseSmokeSecret = "release-smoke-secret-" + "s".repeat(32);

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function success(result) {
  return { success: true, errors: [], messages: [], result };
}

const initialSecrets = Object.freeze([
  { name: "BETTER_AUTH_SECRET", type: "secret_text" },
  { name: "GOOGLE_CLIENT_ID", type: "secret_text" },
  { name: "GOOGLE_CLIENT_SECRET", type: "secret_text" },
  { name: "BREVO_API_KEY", type: "secret_text" },
]);

const initialSettingsBindings = Object.freeze([
  { name: "BETTER_AUTH_SECRET", type: "secret_text" },
  { name: "GOOGLE_CLIENT_ID", type: "secret_text" },
  { name: "GOOGLE_CLIENT_SECRET", type: "secret_text" },
]);

function initialSettings(bindings = []) {
  return success({ bindings: [...initialSettingsBindings, ...bindings] });
}

function confirmedSecrets() {
  return success([
    ...initialSecrets,
    { name: "AZYLGO_RELEASE_SMOKE_SECRET", type: "secret_text" },
  ]);
}

function confirmedSettings(type = "secret_text", bindings = []) {
  return success({
    bindings: [
      ...initialSettingsBindings,
      { name: "AZYLGO_RELEASE_SMOKE_SECRET", type },
      ...bindings,
    ],
  });
}

function queueFetch(responses, calls) {
  return async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (responses.length === 0) throw new Error("Unexpected fetch.");
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next(url, init) : next;
  };
}

function options(fetchImpl, overrides = {}) {
  return {
    accountId,
    workerName,
    releaseSmokeSecret,
    credential: { name: "primary", token },
    fetchImpl,
    sleepImpl: async () => {},
    ...overrides,
  };
}

test("worker-secret gate audits OAuth first, writes one masked value and confirms exact bindings", async () => {
  const calls = [];
  const evidence = await ensureCloudflareWorkerSecrets(options(queueFetch([
    json(success(initialSecrets)),
    json(initialSettings()),
    json(success({ name: "AZYLGO_RELEASE_SMOKE_SECRET", type: "secret_text" })),
    json(confirmedSecrets()),
    json(confirmedSettings()),
  ], calls)));

  assert.equal(calls.length, 5);
  assert.deepEqual(calls.map((call) => call.init.method), ["GET", "GET", "PUT", "GET", "GET"]);
  assert.match(calls[0].url, /\/workers\/scripts\/azylgo\/secrets$/);
  assert.match(calls[1].url, /\/workers\/scripts\/azylgo\/settings$/);
  for (const call of calls) assert.equal(call.init.headers.authorization, `Bearer ${token}`);
  assert.deepEqual(JSON.parse(calls[2].init.body), {
    name: "AZYLGO_RELEASE_SMOKE_SECRET",
    text: releaseSmokeSecret,
    type: "secret_text",
  });
  assert.deepEqual(evidence.requiredSecretsPresent, [
    "BETTER_AUTH_SECRET",
    "AZYLGO_RELEASE_SMOKE_SECRET",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
  ]);
  assert.deepEqual(evidence.socialProvidersConfigured, { google: true });
  assert.deepEqual(evidence.unsupportedSocialSecretsAbsent, [
    "APPLE_CLIENT_ID",
    "APPLE_CLIENT_SECRET",
  ]);
  assert.deepEqual(evidence.legacyRollbackSecretsPreserved, ["BREVO_API_KEY"]);
  assert.equal(evidence.workerSecretCredentialSource, "primary");
  assert.equal(evidence.sensitiveValuesRecorded, false);
  assert.doesNotMatch(JSON.stringify(evidence), new RegExp(releaseSmokeSecret));
  assert.doesNotMatch(JSON.stringify(evidence), new RegExp(token));
});

test("worker-secret PUT retries only bounded transient responses", async () => {
  const calls = [];
  const delays = [];
  const evidence = await ensureCloudflareWorkerSecrets(options(queueFetch([
    json(success(initialSecrets)),
    json(initialSettings()),
    json({ success: false, errors: [{ code: 10001, message: "temporary" }] }, 500),
    json({ success: false, errors: [{ code: 1015, message: "rate" }] }, 429),
    json(success({ name: "AZYLGO_RELEASE_SMOKE_SECRET", type: "secret_text" })),
    json(confirmedSecrets()),
    json(confirmedSettings()),
  ], calls), {
    sleepImpl: async (delayMs) => delays.push(delayMs),
  }));

  assert.equal(evidence.workerSecretCredentialSource, "primary");
  assert.deepEqual(delays, [500, 1_500]);
  assert.equal(calls.filter((call) => call.init.method === "PUT").length, 3);
});

test("authorization rejection fails immediately with only safe status and numeric codes", async () => {
  const calls = [];
  const privateMessage = `do not print ${token} ${releaseSmokeSecret}`;
  await assert.rejects(
    ensureCloudflareWorkerSecrets(options(queueFetch([
      json(success(initialSecrets)),
      json(initialSettings()),
      json({
        success: false,
        errors: [
          { code: 10000, message: privateMessage },
          { code: 10000, message: "duplicate" },
          { code: "unsafe-code", message: "ignored" },
        ],
      }, 403),
    ], calls))),
    (error) => {
      assert.equal(
        error.message,
        "worker-secret-put failed using primary (HTTP 403; Cloudflare codes 10000).",
      );
      assert.doesNotMatch(error.message, new RegExp(token));
      assert.doesNotMatch(error.message, new RegExp(releaseSmokeSecret));
      assert.doesNotMatch(error.message, /do not print|unsafe-code/);
      return true;
    },
  );
  assert.equal(calls.filter((call) => call.init.method === "PUT").length, 1);
});

test("malformed 2xx secret response fails closed without retry", async () => {
  const calls = [];
  await assert.rejects(
    ensureCloudflareWorkerSecrets(options(queueFetch([
      json(success(initialSecrets)),
      json(initialSettings()),
      json(success({ name: "AZYLGO_RELEASE_SMOKE_SECRET", type: "plain_text" })),
    ], calls))),
    /worker-secret-put failed using primary \(HTTP 200\)/,
  );
  assert.equal(calls.filter((call) => call.init.method === "PUT").length, 1);
});

test("a nominal success with malformed or non-empty envelope diagnostics fails closed", async (t) => {
  for (const payload of [
    { success: true, errors: { code: 1000 }, messages: [], result: initialSecrets },
    { success: true, errors: [], messages: [{ code: 1000 }], result: initialSecrets },
  ]) {
    await t.test(JSON.stringify(payload.errors), async () => {
      const calls = [];
      await assert.rejects(
        ensureCloudflareWorkerSecrets(options(queueFetch([json(payload)], calls))),
        /worker-secret-audit failed using primary \(HTTP 200/,
      );
      assert.equal(calls.length, 1);
    });
  }
});

test("oversized Cloudflare responses are rejected without parsing or echoing them", async () => {
  const calls = [];
  const oversized = `{"success":false,"private":"${"x".repeat(70 * 1024)}"}`;
  await assert.rejects(
    ensureCloudflareWorkerSecrets(options(queueFetch([
      new Response(oversized, { status: 502 }),
      new Response(oversized, { status: 502 }),
      new Response(oversized, { status: 502 }),
    ], calls))),
    (error) => {
      assert.equal(error.message, "worker-secret-audit failed using primary (HTTP 502)." );
      assert.doesNotMatch(error.message, /private|xxxxx/);
      return true;
    },
  );
  assert.equal(calls.length, 3);
});

test("network failures retry three times and never expose secret material", async () => {
  const calls = [];
  const delays = [];
  await assert.rejects(
    ensureCloudflareWorkerSecrets(options(queueFetch([
      json(success(initialSecrets)),
      json(initialSettings()),
      new Error(`network ${token}`),
      new Error(`network ${releaseSmokeSecret}`),
      new Error("network"),
    ], calls), {
      sleepImpl: async (delayMs) => delays.push(delayMs),
    })),
    (error) => {
      assert.equal(error.message, "worker-secret-put failed using primary (network error)." );
      assert.doesNotMatch(error.message, new RegExp(token));
      assert.doesNotMatch(error.message, new RegExp(releaseSmokeSecret));
      return true;
    },
  );
  assert.deepEqual(delays, [500, 1_500]);
  assert.equal(calls.filter((call) => call.init.method === "PUT").length, 3);
});

test("same-name plain binding and duplicate secret state fail before mutation", async (t) => {
  await t.test("plain-text settings collision", async () => {
    const calls = [];
    await assert.rejects(
      ensureCloudflareWorkerSecrets(options(queueFetch([
        json(success(initialSecrets)),
        json(initialSettings([{
          name: "AZYLGO_RELEASE_SMOKE_SECRET",
          type: "plain_text",
          text: "forbidden",
        }])),
      ], calls))),
      /invalid AZYLGO_RELEASE_SMOKE_SECRET binding/,
    );
    assert.equal(calls.some((call) => call.init.method === "PUT"), false);
  });

  await t.test("duplicate secret list", async () => {
    const calls = [];
    await assert.rejects(
      ensureCloudflareWorkerSecrets(options(queueFetch([
        json(success([...initialSecrets, initialSecrets[0]])),
      ], calls))),
      /invalid Worker secret list/,
    );
    assert.equal(calls.some((call) => call.init.method === "PUT"), false);
  });
});

test("Google and Apple invariants are checked before settings or mutation", async (t) => {
  await t.test("incomplete Google pair", async () => {
    const calls = [];
    await assert.rejects(
      ensureCloudflareWorkerSecrets(options(queueFetch([
        json(success(initialSecrets.filter((item) => item.name !== "GOOGLE_CLIENT_SECRET"))),
      ], calls))),
      /incomplete google OAuth credential pair/,
    );
    assert.equal(calls.length, 1);
  });

  await t.test("unsupported Apple secret", async () => {
    const calls = [];
    await assert.rejects(
      ensureCloudflareWorkerSecrets(options(queueFetch([
        json(success([
          ...initialSecrets,
          { name: "APPLE_CLIENT_ID", type: "secret_text" },
        ])),
      ], calls))),
      /unsupported Apple OAuth Worker secret APPLE_CLIENT_ID/,
    );
    assert.equal(calls.length, 1);
  });

  await t.test("wrong Better Auth secret type", async () => {
    const calls = [];
    await assert.rejects(
      ensureCloudflareWorkerSecrets(options(queueFetch([
        json(success(initialSecrets.map((item) => (
          item.name === "BETTER_AUTH_SECRET" ? { ...item, type: "secret_key" } : item
        )))),
      ], calls))),
      /invalid BETTER_AUTH_SECRET binding/,
    );
    assert.equal(calls.length, 1);
  });
});

test("post-write confirmation requires one exact secret_text binding", async () => {
  const calls = [];
  await assert.rejects(
    ensureCloudflareWorkerSecrets(options(queueFetch([
      json(success(initialSecrets)),
      json(initialSettings()),
      json(success({ name: "AZYLGO_RELEASE_SMOKE_SECRET", type: "secret_text" })),
      json(success([
        ...initialSecrets,
        { name: "AZYLGO_RELEASE_SMOKE_SECRET", type: "secret_key" },
      ])),
      json(confirmedSettings()),
    ], calls))),
    /invalid AZYLGO_RELEASE_SMOKE_SECRET binding/,
  );
});

test("worker-secret mutation accepts only an explicit primary credential", async (t) => {
  for (const scenario of [
    {
      name: "legacy",
      credential: { name: "legacy", token },
      error: /requires the primary credential/,
    },
    {
      name: "missing source",
      credential: { token },
      error: /requires the primary credential/,
    },
    {
      name: "normalized lookalike",
      credential: { name: " Primary ", token },
      error: /requires the primary credential/,
    },
  ]) {
    await t.test(scenario.name, async () => {
      const calls = [];
      const fetchImpl = async (...args) => {
        calls.push(args);
        throw new Error("fetch must not run");
      };
      await assert.rejects(
        ensureCloudflareWorkerSecrets(options(fetchImpl, {
          credential: scenario.credential,
        })),
        scenario.error,
      );
      assert.equal(calls.length, 0);
    });
  }
});

test("successful PUT accepts an omitted or null optional result and proves final state by GET", async (t) => {
  for (const scenario of [
    {
      name: "omitted result",
      payload: { success: true, errors: [], messages: [] },
    },
    {
      name: "null result",
      payload: success(null),
    },
  ]) {
    await t.test(scenario.name, async () => {
      const calls = [];
      const evidence = await ensureCloudflareWorkerSecrets(options(queueFetch([
        json(success(initialSecrets)),
        json(initialSettings()),
        json(scenario.payload),
        json(confirmedSecrets()),
        json(confirmedSettings()),
      ], calls)));
      assert.equal(evidence.workerSecretCredentialSource, "primary");
      assert.equal(calls.filter((call) => call.init.method === "PUT").length, 1);
    });
  }
});

test("PUT retries bounded Cloudflare concurrent-modification responses", async () => {
  const calls = [];
  const delays = [];
  const evidence = await ensureCloudflareWorkerSecrets(options(queueFetch([
    json(success(initialSecrets)),
    json(initialSettings()),
    json({ success: false, errors: [{ code: 10035 }] }, 409),
    json({ success: false, errors: [{ code: 10035 }] }, 400),
    json({ success: true, errors: [], messages: [] }),
    json(confirmedSecrets()),
    json(confirmedSettings()),
  ], calls), {
    sleepImpl: async (delayMs) => delays.push(delayMs),
  }));

  assert.equal(evidence.workerSecretCredentialSource, "primary");
  assert.deepEqual(delays, [500, 1_500]);
  assert.equal(calls.filter((call) => call.init.method === "PUT").length, 3);
});

test("transient audit and confirmation GET failures retry without another PUT", async (t) => {
  await t.test("initial audit GET", async () => {
    const calls = [];
    const delays = [];
    await ensureCloudflareWorkerSecrets(options(queueFetch([
      new Error("temporary"),
      json({ success: false, errors: [{ code: 10001 }] }, 502),
      json(success(initialSecrets)),
      json(initialSettings()),
      json({ success: true, errors: [], messages: [] }),
      json(confirmedSecrets()),
      json(confirmedSettings()),
    ], calls), {
      sleepImpl: async (delayMs) => delays.push(delayMs),
    }));
    assert.deepEqual(delays, [500, 1_500]);
    assert.equal(calls.filter((call) => call.init.method === "PUT").length, 1);
  });

  await t.test("confirmation GET", async () => {
    const calls = [];
    const delays = [];
    await ensureCloudflareWorkerSecrets(options(queueFetch([
      json(success(initialSecrets)),
      json(initialSettings()),
      json({ success: true, errors: [], messages: [] }),
      new Error("temporary"),
      json(confirmedSecrets()),
      json(confirmedSettings()),
    ], calls), {
      sleepImpl: async (delayMs) => delays.push(delayMs),
    }));
    assert.deepEqual(delays, [500]);
    assert.equal(calls.filter((call) => call.init.method === "PUT").length, 1);
  });
});

test("post-write confirmation polls stale secret and settings views without repeating PUT", async (t) => {
  for (const scenario of [
    {
      name: "secret list converges",
      staleSecrets: success(initialSecrets),
      staleSettings: confirmedSettings(),
    },
    {
      name: "settings converge",
      staleSecrets: confirmedSecrets(),
      staleSettings: initialSettings(),
    },
  ]) {
    await t.test(scenario.name, async () => {
      const calls = [];
      const delays = [];
      await ensureCloudflareWorkerSecrets(options(queueFetch([
        json(success(initialSecrets)),
        json(initialSettings()),
        json({ success: true, errors: [], messages: [] }),
        json(scenario.staleSecrets),
        json(scenario.staleSettings),
        json(confirmedSecrets()),
        json(confirmedSettings()),
      ], calls), {
        sleepImpl: async (delayMs) => delays.push(delayMs),
      }));
      assert.deepEqual(delays, [500]);
      assert.equal(calls.filter((call) => call.init.method === "PUT").length, 1);
    });
  }
});

test("persistent stale confirmation fails after a bounded poll and never repeats PUT", async () => {
  const calls = [];
  const delays = [];
  const responses = [
    json(success(initialSecrets)),
    json(initialSettings()),
    json({ success: true, errors: [], messages: [] }),
  ];
  for (let attempt = 0; attempt < 4; attempt += 1) {
    responses.push(json(success(initialSecrets)), json(initialSettings()));
  }
  await assert.rejects(
    ensureCloudflareWorkerSecrets(options(queueFetch(responses, calls), {
      sleepImpl: async (delayMs) => delays.push(delayMs),
    })),
    /did not converge after the accepted update/,
  );
  assert.deepEqual(delays, [500, 1_000, 2_000]);
  assert.equal(calls.filter((call) => call.init.method === "PUT").length, 1);
});

test("missing Better Auth secret is created first with one value reused across retry", async () => {
  const calls = [];
  const delays = [];
  const withoutBetterSecrets = initialSecrets.filter(
    (item) => item.name !== "BETTER_AUTH_SECRET",
  );
  const withoutBetterSettings = initialSettingsBindings.filter(
    (item) => item.name !== "BETTER_AUTH_SECRET",
  );
  const afterBetterSecrets = success([
    ...withoutBetterSecrets,
    { name: "BETTER_AUTH_SECRET", type: "secret_text" },
  ]);
  const afterBetterSettings = success({
    bindings: [
      ...withoutBetterSettings,
      { name: "BETTER_AUTH_SECRET", type: "secret_text" },
    ],
  });
  const evidence = await ensureCloudflareWorkerSecrets(options(queueFetch([
    json(success(withoutBetterSecrets)),
    json(success({ bindings: withoutBetterSettings })),
    json({ success: false, errors: [{ code: 10001 }] }, 500),
    json({ success: true, errors: [], messages: [] }),
    json(afterBetterSecrets),
    json(afterBetterSettings),
    json(success(null)),
    json(confirmedSecrets()),
    json(confirmedSettings()),
  ], calls), {
    sleepImpl: async (delayMs) => delays.push(delayMs),
  }));

  const putBodies = calls
    .filter((call) => call.init.method === "PUT")
    .map((call) => JSON.parse(call.init.body));
  assert.deepEqual(putBodies.map((body) => body.name), [
    "BETTER_AUTH_SECRET",
    "BETTER_AUTH_SECRET",
    "AZYLGO_RELEASE_SMOKE_SECRET",
  ]);
  assert.equal(putBodies[0].text, putBodies[1].text);
  assert.notEqual(putBodies[0].text, releaseSmokeSecret);
  assert.deepEqual(delays, [500]);
  assert.doesNotMatch(JSON.stringify(evidence), new RegExp(putBodies[0].text));
  assert.doesNotMatch(JSON.stringify(evidence), new RegExp(releaseSmokeSecret));
  assert.doesNotMatch(JSON.stringify(evidence), new RegExp(token));
});

test("restricted settings collisions fail closed before or after mutation", async (t) => {
  await t.test("Apple plain-text setting before mutation", async () => {
    const calls = [];
    await assert.rejects(
      ensureCloudflareWorkerSecrets(options(queueFetch([
        json(success(initialSecrets)),
        json(initialSettings([
          { name: "APPLE_CLIENT_ID", type: "plain_text" },
        ])),
      ], calls))),
      /unsupported Apple OAuth Worker secret APPLE_CLIENT_ID/,
    );
    assert.equal(calls.filter((call) => call.init.method === "PUT").length, 0);
  });

  await t.test("missing Better secret with plain-text setting before mutation", async () => {
    const calls = [];
    const withoutBetterSecrets = initialSecrets.filter(
      (item) => item.name !== "BETTER_AUTH_SECRET",
    );
    const settings = [
      ...initialSettingsBindings.filter((item) => item.name !== "BETTER_AUTH_SECRET"),
      { name: "BETTER_AUTH_SECRET", type: "plain_text" },
    ];
    await assert.rejects(
      ensureCloudflareWorkerSecrets(options(queueFetch([
        json(success(withoutBetterSecrets)),
        json(success({ bindings: settings })),
      ], calls))),
      /invalid BETTER_AUTH_SECRET binding/,
    );
    assert.equal(calls.filter((call) => call.init.method === "PUT").length, 0);
  });

  await t.test("release secret_key in secret list before mutation", async () => {
    const calls = [];
    await assert.rejects(
      ensureCloudflareWorkerSecrets(options(queueFetch([
        json(success([
          ...initialSecrets,
          { name: "AZYLGO_RELEASE_SMOKE_SECRET", type: "secret_key" },
        ])),
      ], calls))),
      /invalid AZYLGO_RELEASE_SMOKE_SECRET binding/,
    );
    assert.equal(calls.filter((call) => call.init.method === "PUT").length, 0);
  });

  await t.test("Apple plain-text setting after mutation", async () => {
    const calls = [];
    await assert.rejects(
      ensureCloudflareWorkerSecrets(options(queueFetch([
        json(success(initialSecrets)),
        json(initialSettings()),
        json({ success: true, errors: [], messages: [] }),
        json(confirmedSecrets()),
        json(confirmedSettings("secret_text", [
          { name: "APPLE_CLIENT_SECRET", type: "plain_text" },
        ])),
      ], calls))),
      /unsupported Apple OAuth Worker secret APPLE_CLIENT_SECRET/,
    );
    assert.equal(calls.filter((call) => call.init.method === "PUT").length, 1);
  });

  await t.test("Better plain-text setting after mutation", async () => {
    const calls = [];
    const postSettings = success({
      bindings: [
        { name: "BETTER_AUTH_SECRET", type: "plain_text" },
        { name: "GOOGLE_CLIENT_ID", type: "secret_text" },
        { name: "GOOGLE_CLIENT_SECRET", type: "secret_text" },
        { name: "AZYLGO_RELEASE_SMOKE_SECRET", type: "secret_text" },
      ],
    });
    await assert.rejects(
      ensureCloudflareWorkerSecrets(options(queueFetch([
        json(success(initialSecrets)),
        json(initialSettings()),
        json({ success: true, errors: [], messages: [] }),
        json(confirmedSecrets()),
        json(postSettings),
      ], calls))),
      /invalid BETTER_AUTH_SECRET binding/,
    );
    assert.equal(calls.filter((call) => call.init.method === "PUT").length, 1);
  });
});

test("initial settings enforce duplicate, Google-pair and cross-view invariants before PUT", async (t) => {
  const scenarios = [
    {
      name: "duplicate restricted binding",
      settings: success({
        bindings: [
          ...initialSettingsBindings,
          { name: "GOOGLE_CLIENT_ID", type: "secret_text" },
        ],
      }),
      error: /duplicate restricted Worker binding/,
    },
    {
      name: "incomplete Google pair in settings",
      settings: success({
        bindings: [
          { name: "BETTER_AUTH_SECRET", type: "secret_text" },
          { name: "GOOGLE_CLIENT_ID", type: "secret_text" },
        ],
      }),
      error: /incomplete google OAuth credential pair/,
    },
    {
      name: "wrong Google type in settings",
      settings: success({
        bindings: [
          { name: "BETTER_AUTH_SECRET", type: "secret_text" },
          { name: "GOOGLE_CLIENT_ID", type: "plain_text" },
          { name: "GOOGLE_CLIENT_SECRET", type: "secret_text" },
        ],
      }),
      error: /invalid GOOGLE_CLIENT_ID binding/,
    },
    {
      name: "Better presence mismatch",
      settings: success({
        bindings: [
          { name: "GOOGLE_CLIENT_ID", type: "secret_text" },
          { name: "GOOGLE_CLIENT_SECRET", type: "secret_text" },
        ],
      }),
      error: /inconsistent BETTER_AUTH_SECRET binding/,
    },
  ];

  for (const scenario of scenarios) {
    await t.test(scenario.name, async () => {
      const calls = [];
      await assert.rejects(
        ensureCloudflareWorkerSecrets(options(queueFetch([
          json(success(initialSecrets)),
          json(scenario.settings),
        ], calls))),
        scenario.error,
      );
      assert.equal(calls.filter((call) => call.init.method === "PUT").length, 0);
    });
  }
});

test("non-retryable confirmation failures stop after one PUT without sleeping or leaking", async (t) => {
  const privateDiagnostic = "private-" + token + "-" + releaseSmokeSecret;
  const scenarios = [
    {
      name: "secrets 403",
      confirmation: [
        json({ success: false, errors: [{ code: 10000, message: privateDiagnostic }] }, 403),
      ],
      error: /worker-secret-confirmation-secrets failed using primary \(HTTP 403; Cloudflare codes 10000\)/,
    },
    {
      name: "secrets malformed 2xx",
      confirmation: [
        json(success({ unexpected: privateDiagnostic })),
      ],
      error: /worker-secret-confirmation-secrets returned an invalid Cloudflare response/,
    },
    {
      name: "settings 403",
      confirmation: [
        json(confirmedSecrets()),
        json({ success: false, errors: [{ code: 10000, message: privateDiagnostic }] }, 403),
      ],
      error: /worker-secret-confirmation-settings failed using primary \(HTTP 403; Cloudflare codes 10000\)/,
    },
    {
      name: "settings malformed 2xx",
      confirmation: [
        json(confirmedSecrets()),
        json(success(null)),
      ],
      error: /worker-secret-confirmation-settings returned an invalid Cloudflare response/,
    },
  ];

  for (const scenario of scenarios) {
    await t.test(scenario.name, async () => {
      const calls = [];
      const delays = [];
      await assert.rejects(
        ensureCloudflareWorkerSecrets(options(queueFetch([
          json(success(initialSecrets)),
          json(initialSettings()),
          json({ success: true, errors: [], messages: [] }),
          ...scenario.confirmation,
        ], calls), {
          sleepImpl: async (delayMs) => delays.push(delayMs),
        })),
        (error) => {
          assert.match(error.message, scenario.error);
          assert.doesNotMatch(error.message, new RegExp(token));
          assert.doesNotMatch(error.message, new RegExp(releaseSmokeSecret));
          assert.doesNotMatch(error.message, /private-/);
          return true;
        },
      );
      assert.deepEqual(delays, []);
      assert.equal(calls.filter((call) => call.init.method === "PUT").length, 1);
    });
  }
});

test("Better Auth confirmation is a hard barrier before release-secret mutation", async (t) => {
  const withoutBetterSecrets = initialSecrets.filter(
    (item) => item.name !== "BETTER_AUTH_SECRET",
  );
  const withoutBetterSettings = initialSettingsBindings.filter(
    (item) => item.name !== "BETTER_AUTH_SECRET",
  );

  await t.test("Better never converges", async () => {
    const calls = [];
    const delays = [];
    const responses = [
      json(success(withoutBetterSecrets)),
      json(success({ bindings: withoutBetterSettings })),
      json({ success: true, errors: [], messages: [] }),
    ];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      responses.push(
        json(success(withoutBetterSecrets)),
        json(success({ bindings: withoutBetterSettings })),
      );
    }
    await assert.rejects(
      ensureCloudflareWorkerSecrets(options(queueFetch(responses, calls), {
        sleepImpl: async (delayMs) => delays.push(delayMs),
      })),
      /did not converge after the accepted update/,
    );
    const putBodies = calls
      .filter((call) => call.init.method === "PUT")
      .map((call) => JSON.parse(call.init.body));
    assert.deepEqual(putBodies.map((body) => body.name), ["BETTER_AUTH_SECRET"]);
    assert.deepEqual(delays, [500, 1_000, 2_000]);
  });

  await t.test("Better collides in settings", async () => {
    const calls = [];
    const afterBetterSecrets = success([
      ...withoutBetterSecrets,
      { name: "BETTER_AUTH_SECRET", type: "secret_text" },
    ]);
    const collidedSettings = success({
      bindings: [
        ...withoutBetterSettings,
        { name: "BETTER_AUTH_SECRET", type: "plain_text" },
      ],
    });
    await assert.rejects(
      ensureCloudflareWorkerSecrets(options(queueFetch([
        json(success(withoutBetterSecrets)),
        json(success({ bindings: withoutBetterSettings })),
        json({ success: true, errors: [], messages: [] }),
        json(afterBetterSecrets),
        json(collidedSettings),
      ], calls))),
      /invalid BETTER_AUTH_SECRET binding/,
    );
    const putBodies = calls
      .filter((call) => call.init.method === "PUT")
      .map((call) => JSON.parse(call.init.body));
    assert.deepEqual(putBodies.map((body) => body.name), ["BETTER_AUTH_SECRET"]);
  });
});

test("safe failure formatter rejects untrusted labels and caps codes", () => {
  assert.throws(
    () => safeCloudflareFailure({ operation: "bad operation", candidateName: "primary" }),
    /operation label is invalid/,
  );
  const message = safeCloudflareFailure({
    operation: "worker-secret-put",
    candidateName: "primary",
    status: 400,
    payload: {
      errors: [1, 2, 3, 4, 5, 6].map((code) => ({ code, message: "private" })),
    },
  });
  assert.equal(
    message,
    "worker-secret-put failed using primary (HTTP 400; Cloudflare codes 1,2,3,4,5).",
  );
});
