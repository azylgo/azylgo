import {
  type BetterAuthPlugin,
  type StandardSchemaV1,
} from "better-auth";
import {
  APIError,
  createAuthEndpoint,
  formCsrfMiddleware,
  freshSessionMiddleware,
  sensitiveSessionMiddleware,
} from "better-auth/api";
import {
  deleteVerifiedSelfAccountData,
  INTAKE_RETENTION_ERROR_CODES,
  IntakeRetentionError,
} from "./intake-retention";

type RequestDeletionBody = {
  confirmation: string;
};

const requestDeletionBodySchema: StandardSchemaV1<
  unknown,
  RequestDeletionBody
> = {
  "~standard": {
    version: 1,
    vendor: "azylgo",
    validate(value) {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        return { issues: [{ message: "Invalid request." }] };
      }
      const record = value as Record<string, unknown>;
      const hasConfirmation = Object.hasOwn(record, "confirmation");
      const hasLegacyPassword = Object.hasOwn(record, "password");
      if (Object.keys(record).length !== 1 || hasConfirmation === hasLegacyPassword) {
        return { issues: [{ message: "Invalid request." }] };
      }
      const candidate = hasConfirmation ? record.confirmation : record.password;
      if (typeof candidate !== "string") {
        return { issues: [{ message: "Invalid request." }] };
      }
      const maxLength = hasConfirmation ? 320 : 128;
      if (candidate.length < 1 || candidate.length > maxLength) {
        return { issues: [{ message: "Invalid request." }] };
      }
      return { value: { confirmation: candidate } };
    },
  },
};

export type AccountDeletionLinkedAccount = {
  providerId: string;
  password?: string | null;
};

export async function validVerifiedAccountDeletionConfirmation(input: {
  linkedAccounts: readonly AccountDeletionLinkedAccount[];
  sessionEmail: string;
  confirmation: string;
  verifyPassword: (input: { hash: string; password: string }) => Promise<boolean>;
}) {
  const credential = input.linkedAccounts.find(
    (account) => account.providerId === "credential",
  );
  if (credential) {
    if (!credential.password || input.confirmation.length > 128) return false;
    return input.verifyPassword({
      hash: credential.password,
      password: input.confirmation,
    });
  }
  const googleLinked = input.linkedAccounts.some((account) => account.providerId === "google");
  if (!googleLinked) return false;
  const confirmedEmail = input.confirmation.trim().toLowerCase();
  const sessionEmail = input.sessionEmail.trim().toLowerCase();
  return confirmedEmail.length > 0
    && sessionEmail.length > 0
    && confirmedEmail === sessionEmail;
}
function invalidPassword() {
  return new APIError("BAD_REQUEST", {
    code: "INVALID_PASSWORD",
    message: "The account deletion request could not be accepted.",
  });
}

function deletionFailure(error: unknown) {
  if (error instanceof IntakeRetentionError) {
    return new APIError(
      error.code === INTAKE_RETENTION_ERROR_CODES.scopeUnavailable
        ? "CONFLICT"
        : "SERVICE_UNAVAILABLE",
      {
        code: error.code,
        message: "The account deletion request could not be accepted.",
      },
    );
  }
  return new APIError("SERVICE_UNAVAILABLE", {
    code: INTAKE_RETENTION_ERROR_CODES.databaseUnavailable,
    message: "The account deletion request could not be accepted.",
  });
}

export function verifiedAccountDeletionPlugin(input: {
  database: D1Database;
  bucket: R2Bucket | null;
}): BetterAuthPlugin {
  return {
    id: "azylgo-verified-account-deletion",
    endpoints: {
      requestAccountDeletion: createAuthEndpoint(
        "/request-account-deletion",
        {
          method: "POST",
          body: requestDeletionBodySchema,
          use: [
            formCsrfMiddleware,
            sensitiveSessionMiddleware,
            freshSessionMiddleware,
          ],
          metadata: {
            openapi: {
              description: "Request verified self-account deletion.",
              responses: {
                "200": {
                  description: "Deletion was accepted and access was revoked.",
                },
              },
            },
          },
        },
        async (ctx) => {
          const session = ctx.context.session;
          if (!session.user.emailVerified) {
            throw new APIError("CONFLICT", {
              code: INTAKE_RETENTION_ERROR_CODES.scopeUnavailable,
              message: "The account deletion request could not be accepted.",
            });
          }
          const linkedAccounts = await ctx.context.internalAdapter.findAccounts(session.user.id);
          const validConfirmation = await validVerifiedAccountDeletionConfirmation({
            linkedAccounts,
            sessionEmail: session.user.email,
            confirmation: ctx.body.confirmation,
            verifyPassword: (passwordInput) => ctx.context.password.verify(passwordInput),
          });
          if (!validConfirmation) throw invalidPassword();

          try {
            const result = await deleteVerifiedSelfAccountData({
              authUserId: session.user.id,
              authEmail: session.user.email,
              emailVerified: session.user.emailVerified,
              bindings: {
                db: input.database,
                bucket: input.bucket,
              },
            });
            return ctx.json({
              accepted: true,
              purgeNotBefore: result.purgeNotBefore,
            });
          } catch (error) {
            if (error instanceof APIError) throw error;
            throw deletionFailure(error);
          }
        },
      ),
    },
  };
}
