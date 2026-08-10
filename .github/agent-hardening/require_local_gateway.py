from pathlib import Path


def replace_once(path: str, old: str, new: str, label: str) -> None:
    file_path = Path(path)
    content = file_path.read_text(encoding="utf-8")
    count = content.count(old)
    if count != 1:
        raise SystemExit(f"{label}: expected one match, found {count}")
    file_path.write_text(content.replace(old, new), encoding="utf-8")


replace_once(
    "tools/agent/policy.mjs",
    '''  if (requireProvider && (!providerKey || !baseUrl || !model)) {
    throw new AgentPolicyError(
      "AZYLGO_AGENT_API_KEY, AZYLGO_AGENT_BASE_URL and AZYLGO_AGENT_MODEL are required.",
    );
  }
  if (providerKey) target.OPENAI_API_KEY = providerKey;
  if (baseUrl) target.OPENAI_BASE_URL = baseUrl;
  if (model) target.OPENAI_MODEL = model;
''',
    '''  if (requireProvider && (!providerKey || !baseUrl || !model)) {
    throw new AgentPolicyError(
      "AZYLGO_AGENT_API_KEY, AZYLGO_AGENT_BASE_URL and AZYLGO_AGENT_MODEL are required.",
    );
  }
  if (providerKey && !/^local-gateway-[A-Za-z0-9._-]{8,96}$/.test(providerKey)) {
    throw new AgentPolicyError(
      "The worker may receive only a non-provider local-gateway token.",
    );
  }
  if (baseUrl) {
    let gatewayUrl;
    try {
      gatewayUrl = new URL(baseUrl);
    } catch {
      throw new AgentPolicyError("AZYLGO_AGENT_BASE_URL must be a valid local gateway URL.");
    }
    if (
      gatewayUrl.protocol !== "http:"
      || gatewayUrl.hostname !== "host.containers.internal"
      || !gatewayUrl.port
    ) {
      throw new AgentPolicyError(
        "The worker model endpoint must be an explicit host.containers.internal local gateway.",
      );
    }
  }
  if (providerKey) target.OPENAI_API_KEY = providerKey;
  if (baseUrl) target.OPENAI_BASE_URL = baseUrl;
  if (model) target.OPENAI_MODEL = model;
''',
    "provider environment policy",
)

replace_once(
    "tools/agent/run-qwen.mjs",
    '''  const localHttp = url.protocol === "http:"
    && ["127.0.0.1", "localhost", "host.containers.internal"].includes(url.hostname);
  if (url.protocol !== "https:" && !localHttp) {
    throw new AgentPolicyError("The model endpoint must use HTTPS, except for an explicit local gateway.");
  }
''',
    '''  const localGateway = url.protocol === "http:"
    && url.hostname === "host.containers.internal"
    && Boolean(url.port);
  if (!localGateway) {
    throw new AgentPolicyError(
      "The worker model endpoint must be an explicit host.containers.internal local gateway.",
    );
  }
''',
    "runner gateway URL policy",
)

replace_once(
    "ops/agent-worker/run-container.sh",
    '''for required_key in AZYLGO_AGENT_API_KEY AZYLGO_AGENT_BASE_URL AZYLGO_AGENT_MODEL; do
  grep -qE "^${required_key}=.+" "${ENV_FILE}" || {
    echo "Missing ${required_key} in PROVIDER_ENV." >&2
    exit 78
  }
done

ALLOW_ENG2=''',
    '''for required_key in AZYLGO_AGENT_API_KEY AZYLGO_AGENT_BASE_URL AZYLGO_AGENT_MODEL; do
  grep -qE "^${required_key}=.+" "${ENV_FILE}" || {
    echo "Missing ${required_key} in PROVIDER_ENV." >&2
    exit 78
  }
done

PROVIDER_KEY="$(sed -n 's/^AZYLGO_AGENT_API_KEY=//p' "${ENV_FILE}" | tail -n 1)"
PROVIDER_BASE_URL="$(sed -n 's/^AZYLGO_AGENT_BASE_URL=//p' "${ENV_FILE}" | tail -n 1)"
[[ "${PROVIDER_KEY}" =~ ^local-gateway-[A-Za-z0-9._-]{8,96}$ ]] || {
  echo "PROVIDER_ENV may contain only a non-provider local-gateway token." >&2
  exit 77
}
[[ "${PROVIDER_BASE_URL}" =~ ^http://host\.containers\.internal:[0-9]{2,5}/ ]] || {
  echo "PROVIDER_ENV must point to an explicit host.containers.internal local gateway." >&2
  exit 77
}

ALLOW_ENG2=''',
    "host launcher gateway validation",
)

policy_test_path = Path("tests/agent-worker-policy.test.mjs")
policy_tests = policy_test_path.read_text(encoding="utf-8")
policy_tests = policy_tests.replace(
    'AZYLGO_AGENT_API_KEY: "disposable-local-gateway-token",\n    AZYLGO_AGENT_BASE_URL: "https://gateway.invalid/v1",',
    'AZYLGO_AGENT_API_KEY: "local-gateway-azylgo-worker",\n    AZYLGO_AGENT_BASE_URL: "http://host.containers.internal:8787/v1",',
)
policy_tests = policy_tests.replace(
    'assert.equal(child.OPENAI_API_KEY, "disposable-local-gateway-token");\n  assert.equal(child.OPENAI_BASE_URL, "https://gateway.invalid/v1");',
    'assert.equal(child.OPENAI_API_KEY, "local-gateway-azylgo-worker");\n  assert.equal(child.OPENAI_BASE_URL, "http://host.containers.internal:8787/v1");',
)
anchor = 'test("Qwen invocation is pinned, bounded and exposes only filesystem tools", () => {'
if policy_tests.count(anchor) != 1:
    raise SystemExit("Qwen invocation test anchor missing")
policy_tests = policy_tests.replace(
    anchor,
    '''test("child provider configuration rejects direct credentials and external endpoints", () => {
  assert.throws(() => buildChildEnvironment({
    AZYLGO_AGENT_API_KEY: "sk-direct-provider-key",
    AZYLGO_AGENT_BASE_URL: "https://openrouter.ai/api/v1",
    AZYLGO_AGENT_MODEL: "coding-model",
  }), /local-gateway token|local gateway/);
  assert.throws(() => buildChildEnvironment({
    AZYLGO_AGENT_API_KEY: "local-gateway-azylgo-worker",
    AZYLGO_AGENT_BASE_URL: "https://gateway.example/v1",
    AZYLGO_AGENT_MODEL: "coding-model",
  }), /host\.containers\.internal local gateway/);
});

test("Qwen invocation is pinned, bounded and exposes only filesystem tools", () => {''',
)
policy_test_path.write_text(policy_tests, encoding="utf-8")

container_test_path = Path("tests/agent-worker-container.test.mjs")
container_tests = container_test_path.read_text(encoding="utf-8")
container_anchor = '  assert.match(source, /8#\\$\\{ENV_MODE\\} & 077/);\n'
if container_tests.count(container_anchor) != 1:
    raise SystemExit("container gateway test anchor missing")
container_tests = container_tests.replace(
    container_anchor,
    container_anchor
    + '  assert.match(source, /local-gateway-/);\n'
    + '  assert.match(source, /host\\.containers\\.internal/);\n',
)
container_test_path.write_text(container_tests, encoding="utf-8")

replace_once(
    "docs/engineering/ai-worker-foundation.md",
    '''Prefer a host-side gateway that holds the real provider credential. The worker receives a
short-lived gateway token. A direct key is acceptable only when it belongs to an isolated,
low-ceiling prepaid account.''',
    '''Live runs must use a host-side gateway that holds the real provider credential. The
worker receives only a non-provider local token and a `host.containers.internal` endpoint.
A real provider key must never enter the worker container, even when prepaid or limited.''',
    "engineering gateway documentation",
)

replace_once(
    "tools/agent/README.md",
    '''Prefer a host-side model gateway: the real prepaid provider credential stays outside the
worker container, while the container receives only a short-lived gateway token. When a
direct provider key is temporarily used, it must be a separate low-limit prepaid key,
not an account-wide credential.''',
    '''A host-side model gateway is mandatory for live runs. The real prepaid provider
credential stays outside the worker container. The container receives only a non-provider
`local-gateway-*` token and a `host.containers.internal` endpoint. Direct provider keys are
rejected by the runner.''',
    "worker gateway documentation",
)

replace_once(
    "ops/agent-worker/README.md",
    '''AZYLGO_AGENT_API_KEY=short-lived-or-prepaid-limited-token
AZYLGO_AGENT_BASE_URL=https://model-gateway.example.invalid/v1''',
    '''AZYLGO_AGENT_API_KEY=local-gateway-azylgo-worker
AZYLGO_AGENT_BASE_URL=http://host.containers.internal:8787/v1''',
    "host provider example",
)

replace_once(
    "ops/agent-worker/README.md",
    '''The launcher rejects unexpected environment keys. Prefer a local gateway that keeps the
real provider credential outside the worker. During the current no-user/no-real-data
stage, a separate direct provider key is acceptable only when its account is prepaid,
auto-recharge is disabled and the key has a small independent ceiling.

Never use an unrestricted postpaid key. Never store a card or billing credential on this
server.''',
    '''The launcher rejects unexpected environment keys, direct provider credentials and
external provider URLs. A root-managed local gateway keeps the real provider credential
outside the worker account and container. The local token above is not a provider secret.

Never use an unrestricted postpaid key. Never store a card or billing credential on this
server.''',
    "host gateway documentation",
)

status_path = Path("docs/engineering/agent-host-status.md")
status = status_path.read_text(encoding="utf-8")
status = status.replace(
    "- no model-provider credential;",
    "- no model-provider credential;\n- no direct-provider-key path in the worker runner;",
)
status_path.write_text(status, encoding="utf-8")
