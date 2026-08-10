from pathlib import Path
from textwrap import dedent


launcher_path = Path("ops/agent-worker/run-container.sh")
launcher_lines = launcher_path.read_text(encoding="utf-8").splitlines()
network_matches = [
    index for index, line in enumerate(launcher_lines)
    if line.startswith('    --network="${NETWORK}"')
]
if len(network_matches) != 1:
    raise SystemExit(f"expected one launcher network line, found {len(network_matches)}")
launcher_lines.insert(
    network_matches[0] + 1,
    "    --add-host=host.containers.internal:10.0.2.2 " + "\\",
)
launcher_path.write_text("\n".join(launcher_lines) + "\n", encoding="utf-8")


test_path = Path("tests/agent-worker-container.test.mjs")
test_lines = test_path.read_text(encoding="utf-8").splitlines()
ipc_matches = [index for index, line in enumerate(test_lines) if line.strip() == '"--ipc=private",']
if len(ipc_matches) != 1:
    raise SystemExit(f"expected one IPC test line, found {len(ipc_matches)}")
test_lines.insert(ipc_matches[0] + 1, '    "--add-host=host.containers.internal:10.0.2.2",')
test_path.write_text("\n".join(test_lines) + "\n", encoding="utf-8")


readme_path = Path("ops/agent-worker/README.md")
readme = readme_path.read_text(encoding="utf-8")
old_readme = dedent(
    '''
    The bootstrap network defaults to rootless slirp so a direct prepaid model endpoint can be
    tested while AzylGo has no real user data. Before the first real client or production-data
    access, replace this with a named network and egress policy that can reach only the local
    model gateway. The worker still must not receive real user documents, database exports or
    production logs.
    '''
).strip()
new_readme = dedent(
    '''
    The bootstrap network uses rootless slirp with host-loopback access enabled. The launcher
    pins `host.containers.internal` to `10.0.2.2`, the slirp host-loopback address, because the
    default hostname can otherwise resolve to the server's public IPv4 address. The gateway
    itself listens only on `127.0.0.1:8787`; no model-gateway port is exposed by the host
    firewall. Before real user data exists, replace the bootstrap network with a named network
    and an explicit egress policy that can reach only the local gateway and approved package
    mirrors. The worker still must not receive real user documents, database exports or
    production logs.
    '''
).strip()
if readme.count(old_readme) != 1:
    raise SystemExit("host network documentation anchor not found exactly once")
readme_path.write_text(readme.replace(old_readme, new_readme), encoding="utf-8")


Path(".github/agent-hardening/gateway-patch-run.json").unlink(missing_ok=True)
