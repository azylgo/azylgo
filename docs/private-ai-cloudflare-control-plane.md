# Private AI Cloudflare control plane

This is the bounded, fail-closed bootstrap between the production private-AI Worker and any VPC-accessible runtime. It is deliberately runtime-provider-neutral. The only runtime address accepted by the tool is one exact RFC1918 IPv4 address; there is no GCE, Cloud Run, or provider-specific assumption.

## Fixed security contract

- The remotely managed Cloudflare Tunnel is named `azylgo-private-ai-eu`, runs `cloudflared` 2025.7.0 or newer over QUIC/auto, and has no public hostname. Its complete ingress configuration is a terminal `http_status:404` rule.
- The Workers VPC Service is `azylgo-private-ai-runtime`, routes only to the supplied private IPv4 on HTTPS port 8443, exposes no plaintext port, and uses `verify_full`.
- The Worker request URL must use `https://private-ai-origin.azylgo.pl:8443`. That hostname is both the HTTP Host and TLS SNI. The origin certificate must have the exact DNS SAN `private-ai-origin.azylgo.pl` and chain to a public CA trusted by Cloudflare.
- No public DNS record for `private-ai-origin.azylgo.pl` is required. VPC Service routing uses the fixed private address; the hostname exists to bind the request authority and certificate identity.
- There is no public wake URL, hosted `run.app` fallback, or second wake credential. The first signed `GET /v1/capabilities` sent through the exact `PRIVATE_AI_RUNTIME` VPC Service binding initiates scale-from-zero. Connection failures and `503` responses receive one short bounded retry sequence; after it is exhausted, the existing queue retry owns recovery with the same processing attempt and idempotency key.
- Every dossier-bearing route performs that capability request before reading or streaming its request body. Only an exact HTTP `200` capability response permits dossier bytes to cross the VPC binding.
- The repository check can prove the configured service contract, but not a live certificate. Release remains blocked until a deployed synthetic Worker request traverses its VPC binding and succeeds with hostname verification. Never replace that probe with `verify_ca`, a public fallback, or plaintext HTTP.

## External inputs and authority

The one-time operator needs:

1. `CLOUDFLARE_ACCOUNT_ID`: the exact 32-hex-character production account ID.
2. `CLOUDFLARE_API_TOKEN`: a short-lived, account-scoped token with Cloudflare One Connectors Read/Write, Secrets Store Read/Write, Workers R2 Storage Read, and the effective Connectivity Directory Admin authority needed to create the VPC Service. The production deploy identity separately needs Connectivity Directory Bind and Workers Scripts Write.
3. `AZYLGO_SECRETS_STORE_ID`: the existing production Secrets Store ID.
4. `--origin-ipv4`: the stable RFC1918 address reachable from the Tunnel connector. The runtime must listen on 8443 with the exact certificate contract above.
5. `AZYLGO_PRIVATE_AI_TUNNEL_HMAC_VALUE`: the protected canonical base64url encoding of exactly 32 random bytes. It is required for every preflight, check, and provision that observes an existing managed HMAC. Cloudflare stores only a versioned `sha256=<digest>` binding in the secret comment; the tool hashes the protected value locally and never reads or records the payload. A legacy active secret without that binding, or a secret bound to a different digest, blocks before mutation. It is not silently trusted or rotated.
6. A new runner-private path for the Tunnel token and a new runner-private path for JSON evidence. Neither path may already exist.

Before provision, these prerequisites must already exist and pass the GET-only preflight:

- active Secrets Store entries `azylgo-intake-pii-current`, `azylgo-normalized-pdf-callback-hmac`, `azylgo-audit-hmac-key`, and `azylgo-internal-notification-hmac`;
- EU-jurisdiction R2 bucket `azylgo-derivatives-eu` with the exact all-prefix incomplete-multipart abort rule at 86,400 seconds;
- connector-to-Cloudflare outbound UDP 7844, DNS, and time synchronization;
- connector-to-origin network reachability on TCP 8443.

## Deterministic execution

Use the bundled Node runtime or Node 20+ from a private CI runner. Commands below are illustrative; keep environment values in the runner secret facility, never shell history or evidence.

```powershell
node scripts/manage-private-ai-cloudflare-control-plane.mjs plan --origin-ipv4 10.82.0.7
```

The command prints the exact `planDigest` and performs no network request. Save it as the explicit confirmation for the next command.

```powershell
node scripts/manage-private-ai-cloudflare-control-plane.mjs preflight --origin-ipv4 10.82.0.7 --evidence-out .private/preflight.json
node scripts/manage-private-ai-cloudflare-control-plane.mjs provision --origin-ipv4 10.82.0.7 --confirm <planDigest> --tunnel-token-out .private/cloudflared.token --evidence-out .private/provision.json
node scripts/manage-private-ai-cloudflare-control-plane.mjs check --origin-ipv4 10.82.0.7 --evidence-out .private/check.json
```

`preflight` and `check` issue GET requests only. They compare the existing HMAC's content-free comment binding with the locally calculated digest of the protected value. `provision` is idempotent: it reuses only an exact bound secret, rejects ambiguous, legacy-unbound, mismatched, or otherwise drifted identities before mutation, and creates the missing HMAC once with the binding and protected value in the same request. It confirms new secrets become active within a bounded window and writes values with create-new/owner-only file semantics. Evidence contains IDs, methods, the plan digest, rollback journal, and content-free binding digest; it contains neither raw Cloudflare payloads nor secret/token values. Any error after a confirmed mutation writes one create-new sanitized failure-evidence file with the exact plan digest, created IDs, journal and automatic rollback evidence or content-free rollback failure before returning failure.

Immediately import `.private/cloudflared.token` into the runtime secret manager as secret `azylgo-cloudflare-tunnel-token` with a numeric version, start the connector from that secret, then securely remove the runner file. Do not copy the token into GitHub Actions, a Terraform state file, logs, or repository files.

The provision evidence gives the exact `AZYLGO_PRIVATE_AI_VPC_SERVICE_ID` and `AZYLGO_SECRETS_STORE_ID`. The bootstrap creates or reuses only `azylgo-private-ai-tunnel-hmac`; it neither requests a wake credential nor invents a hosted wake URL.

After the connector is healthy, dispatch `.github/workflows/bootstrap-private-ai-cloudflare-control-plane.yml` on `main` with operation `check` and the exact private origin IPv4. The same bounded handoff workflow performs only the GET-based `check`, then uploads `cloudflare-check.json` and `handoff.json` under `private-ai-cloudflare-gcp-check-<run-id>-<run-attempt>`. The handoff binds the exact plan digest, source SHA, workflow, run ID and attempt to the GET-only evidence.

Production selects that immutable artifact by the exact source SHA, run ID and run attempt recorded in `handoff.json`, then derives the VPC Service and Secrets Store IDs from the verified evidence. Do not duplicate either ID as a production Secret.

## Rollback

Use only the provision evidence from the same plan. The confirmation is `rollback.confirmationDigest` inside that evidence.

```powershell
node scripts/manage-private-ai-cloudflare-control-plane.mjs rollback --origin-ipv4 10.82.0.7 --provision-evidence .private/provision.json --confirm <rollbackConfirmationDigest> --evidence-out .private/rollback.json
```

Rollback verifies every identity before deletion, proceeds VPC Service → the newly created tunnel HMAC secret → Tunnel, tolerates already-absent created resources, and preserves all reused resources, prerequisite secrets, and the R2 lifecycle. The VPC Service API returns an empty HTTP 204 on deletion; only that exact DELETE endpoint accepts an empty success, and rollback immediately requires a GET 404 for the same service ID before it can continue to secret or Tunnel deletion. If provision fails after writing the local Tunnel token, automatic failure handling removes that file before rolling back the mutation journal.

For a later manual rollback, use the `rollback` operation of `.github/workflows/bootstrap-private-ai-cloudflare-control-plane.yml`. It accepts only the exact source run ID, run attempt, source SHA, immutable artifact ID and rollback confirmation digest bound to a provision or sanitized failure artifact. The workflow verifies those GitHub and journal identities before using the protected Cloudflare token; it always uploads a new content-free rollback or rollback-failure artifact.

The bootstrap is not the release. A release is eligible only after the connector is healthy, `check` passes, the origin certificate/reachability probe passes through a deployed synthetic Worker VPC request, the existing live VPC binding verifier passes, and all other production workflow gates remain green.
