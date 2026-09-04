import { access, readFile } from "node:fs/promises";
import ts from "typescript";

const PROJECT_ROOT = new URL("../", import.meta.url);

const CLOUDFLARE_WORKERS_STUB =
  "data:text/javascript," + encodeURIComponent(`
    export const env = new Proxy(Object.create(null), {
      get(_target, property) {
        return globalThis.__AZYLGO_TEST_ENV__?.[property];
      }
    });
    export function waitUntil(promise) {
      return Promise.resolve(promise);
    }
    export class WorkflowEntrypoint {
      constructor(ctx, env) {
        this.ctx = ctx;
        this.env = env;
      }
    }
  `);

const CLOUDFLARE_WORKFLOWS_STUB =
  "data:text/javascript," + encodeURIComponent(`
    export class NonRetryableError extends Error {
      constructor(message, name = "NonRetryableError") {
        super(message);
        this.name = name;
      }
    }
  `);

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "cloudflare:workers") {
    return { url: CLOUDFLARE_WORKERS_STUB, shortCircuit: true };
  }
  if (specifier === "cloudflare:workflows") {
    return { url: CLOUDFLARE_WORKFLOWS_STUB, shortCircuit: true };
  }
  // Mirror the `@/*` path mapping declared in tsconfig.json so route handlers
  // and the dossier core resolve identically under the test loader.
  if (specifier.startsWith("@/")) {
    const target = new URL(specifier.slice(2), PROJECT_ROOT);
    for (const suffix of [".ts", ".tsx", "/index.ts", "/index.tsx"]) {
      const candidate = new URL(`${target.href}${suffix}`);
      try {
        await access(candidate);
        return { url: candidate.href, shortCircuit: true };
      } catch {
        // Try the next supported TypeScript module shape.
      }
    }
  }
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    if (specifier.startsWith("next/") && !specifier.endsWith(".js")) {
      return nextResolve(`${specifier}.js`, context);
    }
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && !/\.[a-z0-9]+$/i.test(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    throw error;
  }
}

export async function load(url, context, nextLoad) {
  if (!url.startsWith("file:") || !/\.tsx?$/.test(new URL(url).pathname)) {
    return nextLoad(url, context);
  }

  const source = await readFile(new URL(url), "utf8");
  const result = ts.transpileModule(source, {
    fileName: new URL(url).pathname,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.ReactJSX,
      verbatimModuleSyntax: true,
      sourceMap: false,
    },
  });

  return {
    format: "module",
    source: result.outputText,
    shortCircuit: true,
  };
}
