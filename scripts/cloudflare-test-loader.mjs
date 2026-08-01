const CLOUDFLARE_WORKERS_STUB =
  "data:text/javascript," + encodeURIComponent(`
    export const env = new Proxy(Object.create(null), {
      get(_target, property) {
        return globalThis.__AZYLGO_TEST_ENV__?.[property];
      }
    });
  `);

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "cloudflare:workers") {
    return { url: CLOUDFLARE_WORKERS_STUB, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
