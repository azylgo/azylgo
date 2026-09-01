import { readFile } from "node:fs/promises";
import { sha256Digest } from "../../runtime/src/canonical.mjs";

const repositoryRoot = new URL("../../../", import.meta.url);

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

export async function createPinnedSvgRenderer(fixturePolicy) {
  if (fixturePolicy?.imageRenderer !== "sharp@0.35.0" || fixturePolicy?.vipsVersion !== "8.18.3"
    || fixturePolicy?.fontAssetPath !== "public/legal-forms/fonts/DejaVuSans.ttf"
    || fixturePolicy?.fontAssetSha256 !== "sha256:ae7b7855e115a5966d8b1b3f80f254ccc117ec86f9965e202ee2940453837280") {
    fail("EVAL_FIXTURE_POLICY_INVALID");
  }
  const imported = await import("sharp");
  const sharp = imported.default;
  if (sharp.versions.sharp !== "0.35.0" || sharp.versions.vips !== "8.18.3") {
    fail("EVAL_FIXTURE_RENDERER_VERSION_MISMATCH");
  }
  const font = await readFile(new URL(fixturePolicy.fontAssetPath, repositoryRoot));
  if (sha256Digest(font) !== fixturePolicy.fontAssetSha256) fail("EVAL_FIXTURE_FONT_DIGEST_MISMATCH");
  const embeddedFont = `<style>@font-face{font-family:'AzylGoEval';src:url(data:font/ttf;base64,${font.toString("base64")}) format('truetype');font-weight:normal;font-style:normal}</style>`;
  return async (svg) => {
    if (typeof svg !== "string" || !svg.startsWith("<svg ") || !svg.includes('font-family="AzylGoEval"')) {
      fail("EVAL_FIXTURE_SVG_INVALID");
    }
    const closing = svg.indexOf(">");
    const materialized = svg.slice(0, closing + 1) + embeddedFont + svg.slice(closing + 1);
    return sharp(Buffer.from(materialized, "utf8"), { density: 144, limitInputPixels: 100_000_000 })
      .flatten({ background: "#ffffff" })
      .png({ compressionLevel: 9, adaptiveFiltering: false, palette: false, effort: 10 })
      .toBuffer();
  };
}
