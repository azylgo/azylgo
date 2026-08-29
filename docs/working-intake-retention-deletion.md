# V2 account deletion and retention working brief

Scope is limited to the current verified self-service intake: account, R1 answers,
private intake documents, OCR records, and detention-session leases. Legacy cases,
helper accounts, organizations, and the future reviewer cabinet are intentionally
outside this deletion path and fail closed for manual handling.

Verified deletion is an asynchronous, fail-closed request. A fresh authenticated
session is required. An account with credential sign-in must supply its current
password; an account linked only to Google must supply its exact account email
(ignoring only surrounding whitespace and letter case). A credential-linked
account cannot fall back to email confirmation. Accepting the request atomically
creates a durable account lock, revokes sessions and outstanding user-bound
verification/reset tokens, clears detention leases, and cancels active OCR work.
Portal access and account recreation are denied immediately.

The account remains in a quiescent state for 16 minutes, one minute longer than
the maximum direct-upload authorization. An immediate best-effort sweep aborts
multipart uploads and removes existing R2 objects. After the window, the internal
reconciler freshly enumerates document, OCR source, and TZTC capture keys and runs
the authoritative destructive sequence: R2 first, portal D1 rows second, Better
Auth user last. A delayed PUT after the first sweep is therefore caught before
identity deletion. Any R2 or database failure keeps the lock and authentication
record for an idempotent internal retry.

Only after the auth user is absent does the same atomic database batch create a
content-free receipt and release the lock. Successful cleanup stores only an
unlinkable event kind and timestamps. Encryption keys are never deleted.

The reconciler is exported as a binding-injected function and is awaited by the
existing internal-only, constant-body `/v1/reconcile` worker boundary. It covers
seven-day unverified accounts, 30-day inactive unsubmitted intake data, 24-hour
multipart uploads, malware purge, document deletion queues, pending account
deletions, and expiry of content-free 24-month audit receipts. It has no public
privileged cleanup route and does not depend on an unconfigured queue.

External configuration still required before production sign-off:

- arm the identifier-free production trigger for the internal reconciler;
- verify Cloudflare backup expiration at no more than 90 days;
- run a production-like D1/R2 deletion drill and orphan scan.

No PII, object key, account identifier, or email is written to application logs.
