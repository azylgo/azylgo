import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createApplicantResourceRouteHandlers } from "../app/api/v2/me/dossier/[...resource]/route.ts";
import {
  APPLICANT_DOSSIER_RESOURCES,
  getDossierResource,
  listDossierResource,
} from "../db/dossier/repository.ts";

const db = Object.freeze({ kind: "test-d1" });
const user = Object.freeze({ id: "auth_user_12345678", email: "owner@example.test" });
const principal = Object.freeze({ kind: "applicant", id: "account_12345678" });
const dossier = Object.freeze({
  id: "dossier_12345678",
  owner_account_id: principal.id,
  status: "active",
  revision: 7,
  created_at: "2026-08-01T00:00:00.000Z",
  updated_at: "2026-08-02T00:00:00.000Z",
});

function context(...resource) {
  return { params: Promise.resolve({ resource }) };
}

function dependencies(overrides = {}) {
  return {
    dossierDb: () => db,
    requireApplicantSession: async () => ({ user, principal }),
    ensureApplicantDossier: async () => dossier,
    listDossierResource: async () => ({ items: [], nextCursor: undefined }),
    getDossierResource: async () => {
      throw new Error("UNEXPECTED_DETAIL_READ");
    },
    recordContentAccess: async () => undefined,
    executeApplicantCommand: async () => {
      throw new Error("UNEXPECTED_COMMAND");
    },
    dispatchDossierProcessingJobs: async () => undefined,
    dispatchDossierExport: async () => undefined,
    ...overrides,
  };
}

async function body(response) {
  return JSON.parse(await response.text());
}

function d1Adapter(database) {
  return {
    prepare(sql) {
      const statement = database.prepare(sql);
      let values = [];
      const prepared = {
        bind(...nextValues) {
          values = nextValues;
          return prepared;
        },
        async all() {
          return { results: statement.all(...values), meta: { changes: 0 } };
        },
        async first() {
          return statement.get(...values) ?? null;
        },
      };
      return prepared;
    },
  };
}

async function migratedDatabase() {
  const directory = new URL("../drizzle/", import.meta.url);
  const names = (await readdir(directory)).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort();
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  for (const name of names) {
    const source = await readFile(new URL(`../drizzle/${name}`, import.meta.url), "utf8");
    for (const statement of source.split(/--> statement-breakpoint\s*/).map((value) => value.trim()).filter(Boolean)) {
      database.exec(statement);
    }
  }
  return database;
}

test("applicant handler serves a declared collection and records a bounded list access", async () => {
  let readInput;
  let accessInput;
  const { GET } = createApplicantResourceRouteHandlers(dependencies({
    listDossierResource: async (input) => {
      readInput = input;
      return {
        items: [{ id: "document_12345678", title: "Decision" }],
        nextCursor: "next-cursor",
      };
    },
    recordContentAccess: async (input) => {
      accessInput = input;
    },
  }));

  const response = await GET(
    new Request("https://azylgo.pl/api/v2/me/dossier/documents?cursor=current-cursor"),
    context("documents"),
  );
  const payload = await body(response);

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("etag"), '"rev-7"');
  assert.deepEqual(payload.data.items, [{ id: "document_12345678", title: "Decision" }]);
  assert.equal(payload.meta.nextCursor, "next-cursor");
  assert.equal(readInput.resource, "documents");
  assert.equal(readInput.cursor, "current-cursor");
  assert.equal(readInput.accountId, principal.id);
  assert.equal(accessInput.accessKind, "list");
  assert.equal(accessInput.resourceKind, "documents");
  assert.equal(accessInput.resourceId, "*");
});

test("applicant handler serves an owned detail item instead of rejecting a two-segment path", async () => {
  let detailInput;
  let accessInput;
  const item = { id: "document_12345678", title: "Decision", status: "confirmed" };
  const { GET } = createApplicantResourceRouteHandlers(dependencies({
    getDossierResource: async (input) => {
      detailInput = input;
      return item;
    },
    recordContentAccess: async (input) => {
      accessInput = input;
    },
  }));

  const response = await GET(
    new Request("https://azylgo.pl/api/v2/me/dossier/documents/document_12345678"),
    context("documents", "document_12345678"),
  );
  const payload = await body(response);

  assert.equal(response.status, 200);
  assert.deepEqual(payload.data, item);
  assert.equal(detailInput.resource, "documents");
  assert.equal(detailInput.resourceId, "document_12345678");
  assert.equal(detailInput.accountId, principal.id);
  assert.equal(accessInput.accessKind, "read");
  assert.equal(accessInput.resourceId, "document_12345678");
});

test("pages collection forwards only the owned upload-session filter", async () => {
  let readInput;
  const { GET } = createApplicantResourceRouteHandlers(dependencies({
    listDossierResource: async (input) => {
      readInput = input;
      return { items: [{ id: "page_12345678", pageVersionId: "pagev_12345678" }] };
    },
  }));

  const response = await GET(
    new Request("https://azylgo.pl/api/v2/me/dossier/pages?uploadSessionId=uplsess_12345678"),
    context("pages"),
  );

  assert.equal(response.status, 200);
  assert.equal(readInput.resource, "pages");
  assert.equal(readInput.uploadSessionId, "uplsess_12345678");
  assert.equal(readInput.accountId, principal.id);
});

test("document assembly collection forwards the owned upload-session filter", async () => {
  let readInput;
  const { GET } = createApplicantResourceRouteHandlers(dependencies({
    listDossierResource: async (input) => {
      readInput = input;
      return { items: [{ id: "assembly_12345678", status: "open" }] };
    },
  }));

  const response = await GET(
    new Request("https://azylgo.pl/api/v2/me/dossier/assembly-suggestions?uploadSessionId=uplsess_12345678"),
    context("assembly-suggestions"),
  );

  assert.equal(response.status, 200);
  assert.equal(readInput.resource, "assembly-suggestions");
  assert.equal(readInput.uploadSessionId, "uplsess_12345678");
  assert.equal(readInput.accountId, principal.id);
});

test("privacy preferences alias resolves to the single preferences contract", async () => {
  let readInput;
  let accessInput;
  const preferences = { languageTag: "pl", secondaryLanguageTag: "uk", translationMode: "side_by_side" };
  const { GET } = createApplicantResourceRouteHandlers(dependencies({
    listDossierResource: async (input) => {
      readInput = input;
      return { items: [preferences] };
    },
    recordContentAccess: async (input) => {
      accessInput = input;
    },
  }));

  const response = await GET(
    new Request("https://azylgo.pl/api/v2/me/dossier/privacy/preferences"),
    context("privacy", "preferences"),
  );
  const payload = await body(response);

  assert.equal(response.status, 200);
  assert.deepEqual(payload.data, { preferences });
  assert.equal(readInput.resource, "preferences");
  assert.equal(accessInput.resourceKind, "preferences");
  assert.equal(accessInput.accessKind, "read");
});

test("initial upload-session creation safely uses the dossier revision when If-Match is absent", async () => {
  let commandInput;
  const { POST } = createApplicantResourceRouteHandlers(dependencies({
    executeApplicantCommand: async (input) => {
      commandInput = input;
      return {
        status: 201,
        data: {
          session: { id: "uplsess_12345678", status: "open" },
          dossierRevision: 8,
        },
      };
    },
  }));
  const request = new Request("https://azylgo.pl/api/v2/me/dossier/upload-sessions", {
    method: "POST",
    headers: {
      origin: "https://azylgo.pl",
      "content-type": "application/json",
      "idempotency-key": "upload-session-123",
    },
    body: JSON.stringify({ action: "create", expectedFileCount: 2, expectedTotalBytes: 200 }),
  });

  const response = await POST(request, context("upload-sessions"));
  const payload = await body(response);

  assert.equal(response.status, 201);
  assert.equal(response.headers.get("etag"), '"rev-8"');
  assert.equal(commandInput.expectedRevision, dossier.revision);
  assert.deepEqual(commandInput.path, ["upload-sessions"]);
  assert.equal(payload.data.session.id, "uplsess_12345678");
});

test("all non-initial mutations still fail closed without If-Match", async () => {
  let executed = false;
  const { POST } = createApplicantResourceRouteHandlers(dependencies({
    executeApplicantCommand: async () => {
      executed = true;
      throw new Error("UNREACHABLE");
    },
  }));
  const request = new Request("https://azylgo.pl/api/v2/me/dossier/documents", {
    method: "POST",
    headers: {
      origin: "https://azylgo.pl",
      "content-type": "application/json",
      "idempotency-key": "document-create-123",
    },
    body: JSON.stringify({ action: "create", pageVersionIds: ["pagev_12345678"], title: "Decision" }),
  });

  const response = await POST(request, context("documents"));
  const payload = await body(response);

  assert.equal(response.status, 428);
  assert.equal(payload.error.code, "CAS_REQUIRED");
  assert.equal(executed, false);
});

test("repository compiles every declared applicant collection and resolves pages, privacy, and details on the migrated schema", async (t) => {
  const database = await migratedDatabase();
  t.after(() => database.close());
  const digest = "a".repeat(64);
  database.exec(`
    INSERT INTO accounts(id,email,display_name)
      VALUES ('account_12345678','owner@example.test','Owner');
    INSERT INTO intake_r1_drafts(id,account_id,last_mutation_id)
      VALUES ('intake_12345678','account_12345678','intake-mutation');
    INSERT INTO dossiers(id,owner_account_id,intake_id,revision,last_mutation_id)
      VALUES ('dossier_12345678','account_12345678','intake_12345678',7,'dossier-mutation');
    INSERT INTO dossier_upload_sessions(
      id,dossier_id,created_by_account_id,client_request_id,status,
      expected_file_count,expected_total_bytes,expires_at
    ) VALUES (
      'uplsess_12345678','dossier_12345678','account_12345678','upload-request','completed',
      1,100,'2027-01-01T00:00:00.000Z'
    );
    INSERT INTO source_assets(
      id,dossier_id,upload_session_id,origin,storage_key,original_filename_encrypted,
      declared_content_type,size_bytes,storage_version,status,last_mutation_id,
      uploaded_by_account_id,stored_at
    ) VALUES (
      'asset_12345678','dossier_12345678','uplsess_12345678','dossier_v2',
      'objects/asset_12345678','ag1.k1.iv.file','image/jpeg',100,'asset-version','stored',
      'asset-mutation','account_12345678','2026-08-01T00:00:00.000Z'
    );
    INSERT INTO dossier_pages(id,dossier_id,source_asset_id,source_page_number)
      VALUES ('page_12345678','dossier_12345678','asset_12345678',1);
    INSERT INTO dossier_page_versions(
      id,page_id,version,render_storage_key,render_sha256,width_px,height_px,
      transform_manifest_json,quality_status,created_by_account_id
    ) VALUES (
      'pagev_12345678','page_12345678',1,'renders/page_12345678','${digest}',100,200,
      '{"rotationDegrees":90}','good','account_12345678'
    );
    INSERT INTO dossier_account_preferences(
      account_id,language_tag,secondary_language_tag,translation_mode
    ) VALUES ('account_12345678','pl','uk','side_by_side');
    INSERT INTO dossier_privacy_requests(
      id,dossier_id,account_id,request_kind,status,due_at
    ) VALUES (
      'privacy_12345678','dossier_12345678','account_12345678','access','open',
      '2026-09-01T00:00:00.000Z'
    );
    INSERT INTO dossier_deletion_requests(
      id,dossier_id,requested_by_account_id,status
    ) VALUES ('delete_12345678','dossier_12345678','account_12345678','requested');
  `);

  const adapted = d1Adapter(database);
  const row = database.prepare("SELECT * FROM dossiers WHERE id = ?").get("dossier_12345678");
  for (const resource of APPLICANT_DOSSIER_RESOURCES) {
    const result = await listDossierResource({
      db: adapted,
      dossier: row,
      resource,
      accountId: "account_12345678",
      uploadSessionId: resource === "pages" ? "uplsess_12345678" : null,
    });
    assert.ok(Array.isArray(result.items), resource);
  }

  const pages = await listDossierResource({
    db: adapted,
    dossier: row,
    resource: "pages",
    accountId: "account_12345678",
    uploadSessionId: "uplsess_12345678",
  });
  assert.equal(pages.items.length, 1);
  assert.equal(pages.items[0].pageVersionId, "pagev_12345678");
  assert.equal(pages.items[0].rotation, 90);

  const page = await getDossierResource({
    db: adapted,
    dossier: row,
    resource: "pages",
    resourceId: "page_12345678",
    accountId: "account_12345678",
  });
  assert.equal(page.latestVersion.id, "pagev_12345678");

  const privacy = await listDossierResource({
    db: adapted,
    dossier: row,
    resource: "privacy",
    accountId: "account_12345678",
  });
  assert.deepEqual(new Set(privacy.items.map((item) => item.type)), new Set(["privacy_request", "deletion_request"]));

  for (const resource of APPLICANT_DOSSIER_RESOURCES.filter((value) => value !== "preferences")) {
    await assert.rejects(
      getDossierResource({
        db: adapted,
        dossier: row,
        resource,
        resourceId: "missing_12345678",
        accountId: "account_12345678",
      }),
      (error) => error?.code === "NOT_FOUND",
      resource,
    );
  }
});
