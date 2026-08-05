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
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && !/\.[a-z0-9]+$/i.test(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    throw error;
  }
}

