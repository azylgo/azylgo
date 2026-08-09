# Intake R1 application-layer PII encryption

## Scope

This increment encrypts the following Intake R1 values before they are bound to
a D1 statement:

- given names and family name;
- birth date;
- phone number;
- TZTC number, issue date, and expiry date;
- the complete JSON payload of every immutable intake revision.

The application still returns normalized plaintext only after authenticated
server-side decryption. No plaintext fallback is permitted when key access or
authentication fails.

## Envelope and authenticated context

The stored format is a versioned envelope:

`ag1.<key-id>.<base64url-iv>.<base64url-ciphertext-and-tag>`

`ag1` uses AES-256-GCM, a fresh 96-bit random IV, and a 128-bit
authentication tag. The key ID is rotation metadata, not secret key material.

AAD prevents swapping ciphertext between records:

- mutable fields: `draft:<immutable-draft-id>:field:<column-name>`;
- revision payloads:
  `draft:<immutable-draft-id>:revision:<immutable-version>:payload`.

Empty optional fields remain the empty string. Every non-empty protected value
must be a valid authenticated envelope before it is returned to application
code.

## Cloudflare Secrets Store contract

Production needs these bindings and non-secret identifiers:

- `INTAKE_PII_KEY_CURRENT`: required Secrets Store binding containing exactly
  32 random bytes encoded as base64 or base64url;
- `INTAKE_PII_KEY_ID`: required non-secret identifier for the current key;
- `INTAKE_PII_KEY_PREVIOUS`: optional previous Secrets Store binding;
- `INTAKE_PII_PREVIOUS_KEY_ID`: required exactly when the previous binding is
  present.

The Worker calls `.get()` on a Secrets Store binding for each request. It does
not hardcode, log, or persist key material. A missing binding, provider failure,
invalid key, incomplete previous-key pair, unknown envelope key, failed
authentication tag, or invalid UTF-8 fails closed. Storage exposes only stable
`PII_KEY_UNAVAILABLE` or `PII_DATA_UNAVAILABLE` errors.

Cloudflare configuration reference:
https://developers.cloudflare.com/secrets-store/integrations/workers/

## Existing-row migration

Schema migration 2 adds `intake_r1_pii_migrations`. The marker records only
the envelope version and current key ID; it contains no user data.

On authenticated access, a draft without a current marker is migrated in place:

1. Read the draft and every immutable revision.
2. Validate existing envelopes with their AAD, or validate legacy revision JSON.
3. Encrypt legacy plaintext and re-encrypt previous-key envelopes with the
   current key.
4. Update the draft with its business version and old protected values in the
   predicate; update revisions with their immutable version and old payload.
5. In the same D1 batch, write the marker only if all protected draft values are
   the generated values and every revision has the current envelope prefix.
6. Retry a bounded number of times when a concurrent CAS save wins.

The migration does not increment the user-visible onboarding version or change
`updated_at`. A conflict cannot mark a partially migrated row as complete.
Repeated access is idempotent.

## Rotation runbook

1. Keep the old current key as the previous binding and previous key ID.
2. Install a new current binding and unique current key ID.
3. Deploy both bindings together. Accessed drafts are authenticated and
   rewritten to the new key before their marker advances.
4. Run a controlled full-draft migration before retiring the previous key.
5. Verify there is no draft missing a marker and no marker whose
   `envelope_version` or `key_id` differs from the new current values.
6. Only then remove both previous-key settings in a later deployment.

Removing the previous key before all rows and revisions migrate intentionally
makes those rows unavailable rather than exposing or accepting plaintext.

## Release gates

This code is not a substitute for infrastructure setup. Production use remains
blocked until the Secrets Store bindings are created in the production Worker,
the 32-byte current key is generated and backed up under the approved key
custody process, a recovery/rotation exercise succeeds, and a database scan
confirms that every existing Intake R1 draft has a current migration marker.
