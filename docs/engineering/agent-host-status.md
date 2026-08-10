# External implementation host status

**Status:** provisioned and audited; model access remains disabled.

The first AzylGo worker host exists outside the application deployment and has passed the
foundation smoke checks. It runs the reviewed Qwen Code worker image under rootless
Podman, with key-only non-root administration, password and root SSH disabled, an active
host firewall, fail2ban, unattended security updates and an 8 GB swap file.

The Qwen process starts in safe and bare modes with chat recording disabled. Its core-tool
allowlist contains only repository file reading, searching and editing tools; shell,
monitor, web, skill and subagent tools are explicitly unavailable.

The worker accepts only a non-provider `local-gateway-*` token and a
`host.containers.internal` endpoint. The real provider credential must remain in a
root-managed gateway outside the worker account and container.

The host currently contains:

- the reviewed bounded-worker control files;
- a local Git bundle for disposable no-remote worker clones;
- the pinned Qwen Code worker image;
- no model-provider credential;
- no direct-provider-key path in the worker runner;
- no GitHub repository credential;
- no Cloudflare or production credential;
- no application secret or real user data.

A paid or prepaid model may not be connected until its billing shape has a hard ceiling and
auto-recharge is disabled. After connection, the first runs remain shadow-mode `ENG-0/1`
tasks whose patches cannot push, merge or deploy.
