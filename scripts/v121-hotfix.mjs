import { gunzipSync } from "node:zlib";
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const loader = readFileSync("scripts/v121-apply.mjs", "utf8");
const payloadBlock = loader.match(/const payload = \[([\s\S]*?)\]\.join\(""\);/);
if (!payloadBlock) throw new Error("The staged v1.21 patch payload was not found.");
const payload = [...payloadBlock[1].matchAll(/"([A-Za-z0-9+/=]+)"/g)]
  .map((match) => match[1])
  .join("");
let source = gunzipSync(Buffer.from(payload, "base64")).toString("utf8");

function patch(before, after, label) {
  const matches = source.split(before).length - 1;
  if (matches !== 1) throw new Error(`Expected one ${label} patch site, found ${matches}.`);
  source = source.replace(before, after);
}

patch(
  String.raw`replaceRegex(
  "db/v120-handover.ts",
  /(export async function previewManagedProfileHandover[\s\S]*?const invitation = await invitationForToken\(db, account, token\);\n)  await assertNoAutomaticMerge\(db, account\.id, invitation\.profile_id\);\n/,
  "$1",
);`,
  String.raw`replaceOnce(
  "db/v120-handover.ts",
  "  const invitation = await invitationForToken(db, account, token);\n  await assertNoAutomaticMerge(db, account.id, invitation.profile_id);\n  await assertNoOrganizationAccess(db, invitation.profile_id);",
  "  const invitation = await invitationForToken(db, account, token);\n  await assertNoOrganizationAccess(db, invitation.profile_id);",
);`,
  "handover preview",
);

patch(
  String.raw`replaceOnce(
  "app/api/portal/v118/route.ts",
  '      return response(await getV118WorkspaceState(user));',
  '      return response(await getV118WorkspaceState(user, undefined, profileId));',
);`,
  String.raw`replaceOnce(
  "app/api/portal/v118/route.ts",
  '      await startV118UploadSession(user, profileId);\n      return response(await getV118WorkspaceState(user));',
  '      await startV118UploadSession(user, profileId);\n      return response(await getV118WorkspaceState(user, undefined, profileId));',
);`,
  "upload-session API",
);

const expanded = resolve(".v121-apply-expanded.mjs");
writeFileSync(expanded, source, "utf8");
try {
  await import(pathToFileURL(expanded).href);
} finally {
  unlinkSync(expanded);
  unlinkSync("scripts/v121-hotfix.mjs");
}
