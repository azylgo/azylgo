import {
  type BetterAuthPlugin,
  type StandardSchemaV1,
} from "better-auth";
import {
  APIError,
  createAuthEndpoint,
  formCsrfMiddleware,
} from "better-auth/api";
import {
  deleteUnverifiedAuthAccountRecord,
  INTAKE_RETENTION_ERROR_CODES,
} from "./intake-retention";

type DeleteUnverifiedBody = {
  email: string;
  password: string;
};

const deleteUnverifiedBodySchema: StandardSchemaV1<
  unknown,
  DeleteUnverifiedBody
> = {
  "~standard": {
    version: 1,
    vendor: "azylgo",
    validate(value) {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        return { issues: [{ message: "Invalid request." }] };
      }
      const body = value as Record<string, unknown>;
      const email = typeof body.email === "string"
        ? body.email.trim().toLowerCase()
        : "";
      const password = typeof body.password === "string" ? body.password : "";
      if (
        email.length < 3
        || email.length > 254
        || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        || password.length < 1
        || password.length > 128
      ) {
        return { issues: [{ message: "Invalid request." }] };
      }
      return { value: { email, password } };
    },
  },
};

function genericDeletionFailure() {
  return new APIError("BAD_REQUEST", {
    code: INTAKE_RETENTION_ERROR_CODES.unverifiedDeleteFailed,
    message: "The unverified account could not be deleted.",
  });
}

function unavailableDeletionFailure() {
  return new APIError("SERVICE_UNAVAILABLE", {
    code: INTAKE_RETENTION_ERROR_CODES.unverifiedDeleteFailed,
    message: "The unverified account could not be deleted.",
  });
}

export function unverifiedAccountDeletionPlugin(
  database: D1Database,
): BetterAuthPlugin {
  return {
    id: "azylgo-unverified-account-deletion",
    endpoints: {
      deleteUnverifiedAccount: createAuthEndpoint(
        "/delete-unverified-user",
        {
          method: "POST",
          body: deleteUnverifiedBodySchema,
          use: [formCsrfMiddleware],
          metadata: {
            openapi: {
              description: "Delete an unverified account after credential proof.",
              responses: {
                "200": {
                  description: "The unverified account was deleted.",
                },
              },
            },
          },
        },
        async (ctx) => {
          const found = await ctx.context.internalAdapter.findUserByEmail(
            ctx.body.email,
          );
          if (!found || found.user.emailVerified) {
            await ctx.context.password.hash(ctx.body.password);
            throw genericDeletionFailure();
          }

          const credential = (await ctx.context.internalAdapter.findAccounts(found.user.id)).find(
            (account) => account.providerId === "credential" && account.password,
          );
          if (!credential?.password) {
            await ctx.context.password.hash(ctx.body.password);
            throw genericDeletionFailure();
          }

          const validPassword = await ctx.context.password.verify({
            hash: credential.password,
            password: ctx.body.password,
          });
          if (!validPassword) throw genericDeletionFailure();

          try {
            const deleted = await deleteUnverifiedAuthAccountRecord({
              db: database,
              authUserId: found.user.id,
              createdAtOrBefore: new Date().toISOString(),
            });
            if (!deleted) throw genericDeletionFailure();
          } catch (error) {
            if (error instanceof APIError) throw error;
            throw unavailableDeletionFailure();
          }

          return ctx.json({ success: true });
        },
      ),
    },
  };
}
