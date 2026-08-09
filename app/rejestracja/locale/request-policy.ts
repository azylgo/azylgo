export const LOCALE_REQUEST_MAX_BODY_BYTES = 256;

export function isStrictLocaleMutationOrigin(input: {
  origin: string | null;
  requestOrigin: string;
  fetchSite: string | null;
}) {
  return input.origin === input.requestOrigin
    && (input.fetchSite === null || input.fetchSite === "same-origin");
}
