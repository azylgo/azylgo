# External implementation host status

**Status:** provisioned, audited and connected to a bounded prepaid model gateway; live work remains shadow-only.

The first AzylGo worker host exists outside the application deployment and has passed the
foundation smoke checks. It runs the reviewed Qwen Code worker image under rootless
Podman, with key-only non-root administration, password and root SSH disabled, an active
host firewall, fail2ban, unattended security updates and an 8 GB swap file.

The Qwen process starts in bare single-shot mode with chat recording disabled. Its
explicit core-tool allowlist contains only repository file reading, searching and editing
tools; shell, monitor, web, skill and subagent tools are explicitly unavailable. Qwen safe
mode is not enabled because version 0.21.8 ignores `--core-tools` while safe mode is active.

The worker accepts only a non-provider `local-gateway-*` token and a
`host.containers.internal` endpoint. The real OpenRouter credential is readable only by
the root-managed gateway service. The key is non-management, has a lifetime USD 10 limit,
no limit reset, and the gateway is bound only to host loopback.

The host currently contains:

- the reviewed bounded-worker control files;
- a local Git bundle for disposable no-remote worker clones;
- the pinned Qwen Code worker image;
- the host-side model gateway and bounded provider credential;
- no direct-provider-key path in the worker runner;
- no GitHub repository credential in the worker account or container;
- no Cloudflare or production credential;
- no application secret or real user data.

The first runs remain disposable shadow-mode `ENG-0/1` tasks whose patches cannot push,
merge or deploy. A second worker is not enabled until the first worker produces stable,
accepted patches with measured cost.
