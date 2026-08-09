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
  password: string;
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
      const password = typeof (value as Record<string, unknown>).password === "string"
        ? (value as Record<string, string>).password
        : "";
      if (password.length < 1 || password.length > 128) {
        return { issues: [{ message: "Invalid request." }] };
      }
      return { value: { password } };
    },
  },
};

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
          const credential = (
            await ctx.context.internalAdapter.findAccounts(session.user.id)
          ).find((account) => account.providerId === "credential" && account.password);
          if (!credential?.password) throw invalidPassword();

          const validPassword = await ctx.context.password.verify({
            hash: credential.password,
            password: ctx.body.password,
          });
          if (!validPassword) throw invalidPassword();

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
