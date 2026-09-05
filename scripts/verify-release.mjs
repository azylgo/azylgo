import { readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EXPECTED_RELEASE = Object.freeze({
  productVersion: "v1",
  packageVersion: "1.0.0",
  releaseDate: "2026-08-27",
  schemaVersion: "0040",
  minimumRollbackCommit: "b3c18dc70192d5788d922162c9bed5f485823a33",
});

function invariant(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function readJson(rootDirectory, relativePath) {
  const source = await readFile(join(rootDirectory, relativePath), "utf8");

  try {
    return JSON.parse(source);
  } catch (error) {
    throw new Error(`${relativePath} is not valid JSON`, { cause: error });
  }
}

function verifyFormats(manifest) {
  invariant(
    /^v(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){0,2}$/.test(manifest.productVersion),
    "release.json productVersion must use the public v1 or v1.x format",
  );
  invariant(
    /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(manifest.packageVersion),
    "release.json packageVersion must be a clean three-part semantic version",
  );
  invariant(
    /^\d{4}-\d{2}-\d{2}$/.test(manifest.releaseDate),
    "release.json releaseDate must use YYYY-MM-DD",
  );

  const parsedReleaseDate = new Date(`${manifest.releaseDate}T00:00:00.000Z`);
  invariant(
    !Number.isNaN(parsedReleaseDate.valueOf()) &&
      parsedReleaseDate.toISOString().slice(0, 10) === manifest.releaseDate,
    "release.json releaseDate must be a real calendar date",
  );
  invariant(/^\d{4}$/.test(manifest.schemaVersion), "release.json schemaVersion must use four digits");
  invariant(
    /^[a-f0-9]{40}$/.test(manifest.minimumRollbackCommit),
    "release.json minimumRollbackCommit must be a full lowercase Git commit",
  );
}

function verifyManifest(manifest) {
  const actualKeys = Object.keys(manifest).sort();
  const expectedKeys = Object.keys(EXPECTED_RELEASE).sort();
  invariant(
    JSON.stringify(actualKeys) === JSON.stringify(expectedKeys),
    `release.json must contain exactly: ${expectedKeys.join(", ")}`,
  );
  verifyFormats(manifest);

  for (const [key, expectedValue] of Object.entries(EXPECTED_RELEASE)) {
    invariant(manifest[key] === expectedValue, `release.json ${key} must be ${expectedValue}`);
  }
}

function verifyPackageVersions(manifest, packageJson, packageLock) {
  invariant(packageJson.version === manifest.packageVersion, "package.json version must match release.json");
  invariant(packageLock.version === manifest.packageVersion, "package-lock.json version must match release.json");
  invariant(
    packageLock.packages?.[""]?.version === manifest.packageVersion,
    "package-lock.json root package version must match release.json",
  );
}

async function verifyMigrationState(rootDirectory, manifest) {
  const migrationNames = (await readdir(join(rootDirectory, "drizzle")))
    .filter((name) => name.endsWith(".sql"))
    .sort();
  invariant(migrationNames.length > 0, "drizzle must contain versioned SQL migrations");
  invariant(
    migrationNames.every((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)),
    "every drizzle SQL migration must use a four-digit version and clean tag",
  );

  const migrationVersions = migrationNames.map((name) => name.slice(0, 4));
  invariant(
    new Set(migrationVersions).size === migrationVersions.length,
    "drizzle migration version prefixes must be unique",
  );

  const latestMigrationName = migrationNames.at(-1);
  const latestMigrationTag = latestMigrationName.slice(0, -".sql".length);
  invariant(
    latestMigrationName.startsWith(`${manifest.schemaVersion}_`),
    "release.json schemaVersion must match the latest SQL migration",
  );

  const journal = await readJson(rootDirectory, "drizzle/meta/_journal.json");
  invariant(Array.isArray(journal.entries) && journal.entries.length > 0, "drizzle journal must have entries");
  const journalIndexes = journal.entries.map((entry) => entry.idx);
  const journalTags = journal.entries.map((entry) => entry.tag);
  invariant(new Set(journalIndexes).size === journalIndexes.length, "drizzle journal indexes must be unique");
  invariant(new Set(journalTags).size === journalTags.length, "drizzle journal tags must be unique");

  const latestJournalEntry = journal.entries.at(-1);
  invariant(
    latestJournalEntry.idx === journal.entries.length - 1,
    "the latest drizzle journal index must be contiguous",
  );
  invariant(
    latestJournalEntry.tag === latestMigrationTag,
    "the latest drizzle journal entry must match the latest SQL migration",
  );

  return latestMigrationTag;
}

async function verifyCompileTimeRelease(rootDirectory, manifest) {
  const source = await readFile(join(rootDirectory, "lib/release.ts"), "utf8");
  const expectedLiterals = [
    `export const AZYLGO_RELEASE = "${manifest.productVersion}";`,
    `export const AZYLGO_RELEASE_DATE = "${manifest.releaseDate}";`,
    `export const AZYLGO_SCHEMA_VERSION = "${manifest.schemaVersion}";`,
  ];

  for (const literal of expectedLiterals) {
    invariant(source.includes(literal), `lib/release.ts must contain: ${literal}`);
  }
  invariant(
    !/(?:process\.env|isV118Enabled|v1\.17\.5|v1\.27)/.test(source),
    "lib/release.ts must not derive the public release from flags or historical version markers",
  );
}

export async function verifyRelease(rootDirectory = REPOSITORY_ROOT) {
  const [manifest, packageJson, packageLock] = await Promise.all([
    readJson(rootDirectory, "release.json"),
    readJson(rootDirectory, "package.json"),
    readJson(rootDirectory, "package-lock.json"),
  ]);

  verifyManifest(manifest);
  verifyPackageVersions(manifest, packageJson, packageLock);
  const latestMigration = await verifyMigrationState(rootDirectory, manifest);
  await verifyCompileTimeRelease(rootDirectory, manifest);

  return Object.freeze({
    productVersion: manifest.productVersion,
    packageVersion: manifest.packageVersion,
    releaseDate: manifest.releaseDate,
    schemaVersion: manifest.schemaVersion,
    latestMigration,
    minimumRollbackCommit: manifest.minimumRollbackCommit,
  });
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : undefined;

if (invokedPath === import.meta.url) {
  verifyRelease()
    .then((summary) => {
      console.log(`release verified: ${JSON.stringify(summary)}`);
    })
    .catch((error) => {
      console.error(`release verification failed: ${error.message}`);
      process.exitCode = 1;
    });
}
