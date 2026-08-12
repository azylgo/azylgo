import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import { createLifeToLawPdf, lifeToLawPdfTemplate } from "../lib/life-to-law-pdf.ts";
import {
  buildFreeFormDraft,
  classifyLifeEvent,
  detectSafetyRoute,
  LIFE_TO_LAW_PROCEDURE_IDS,
  LIFE_TO_LAW_PROCEDURES,
} from "../lib/life-to-law.ts";

test("the verified registry exposes all ten procedures without presenting a fabricated official form", () => {
  assert.equal(LIFE_TO_LAW_PROCEDURE_IDS.length, 10);
  const procedures = Object.values(LIFE_TO_LAW_PROCEDURES);
  assert.equal(procedures.filter((item) => item.formKind === "OFFICIAL_FORM").length, 4);
  assert.equal(procedures.filter((item) => item.formKind === "FREE_FORM").length, 6);
  for (const procedure of procedures) {
    assert.ok(procedure.questions.length >= 4, `${procedure.id} must collect procedure-specific facts`);
    assert.match(procedure.sourceUrl, /^https:\/\/www\.gov\.pl\/web\/udsc\//);
    assert.equal(procedure.verifiedAt, "2026-08-11");
    if (procedure.formKind === "FREE_FORM") assert.equal(procedure.officialFiles.length, 0);
    if (procedure.formKind === "OFFICIAL_FORM") assert.ok(procedure.officialFiles.length > 0);
  }
});

test("ordinary event descriptions route to every verified procedure", () => {
  const examples = new Map([
    ["Нам нужна денежная помощь вне центра", "IP-SOC-001"],
    ["Я потерял документ TZTC", "IP-DOC-001"],
    ["Dziecko potrzebuje wyprawki szkolnej", "IP-EDU-001"],
    ["Ребёнку нужны учебники для школы", "IP-EDU-002"],
    ["Моё дело идёт 6 месяцев, хочу работать", "IP-WORK-001"],
    ["Я переехал на новый адрес", "IP-PROC-001"],
    ["Pojawiły się nowe dowody i potrzebuję dodatkowego przesłuchania", "IP-PROC-002"],
    ["Прошу допросить свидетеля", "IP-PROC-003"],
    ["Хочу узнать мои данные EURODAC", "IP-DATA-001"],
    ["Нужно исправить неверные данные EURODAC", "IP-DATA-002"],
  ]);
  for (const [input, expected] of examples) assert.equal(classifyLifeEvent(input)[0]?.procedureId, expected, input);
});

test("parallel life events remain separate confirmation candidates", async () => {
  const matches = classifyLifeEvent("Przeprowadziłem się i dziecko potrzebuje podręczników szkolnych");
  assert.deepEqual(matches.map((match) => match.procedureId), ["IP-EDU-002", "IP-PROC-001"]);
  const interfaceSource = await readFile(new URL("../app/konto/LifeToLaw.tsx", import.meta.url), "utf8");
  assert.match(interfaceSource, /setCandidates\(matches\.map/);
  assert.match(interfaceSource, /candidates\.map\(\(procedureId\)/);
  assert.doesNotMatch(interfaceSource, /matches\[0\]\?\.procedureId/);
});

test("urgent detention and negative-decision descriptions leave the ten-form workflow", () => {
  assert.equal(detectSafetyRoute("Меня задержали и держат в центре"), "detention");
  assert.equal(detectSafetyRoute("I received a negative decision and need to appeal"), "negative-decision");
});

test("address copy describes delivery and deadline risk without inventing loss of residence rights", () => {
  const copy = LIFE_TO_LAW_PROCEDURES["IP-PROC-001"].consequence.pl.toLocaleLowerCase("pl-PL");
  assert.match(copy, /doręczon/);
  assert.match(copy, /termin/);
  assert.doesNotMatch(copy, /utrat.*praw.*pobyt/);
});

test("free-form generation uses collected facts and never runs for official forms", () => {
  const draft = buildFreeFormDraft(LIFE_TO_LAW_PROCEDURES["IP-PROC-003"], {
    fullName: "Jan Kowalski",
    caseNumber: "DPU.123",
    witnessName: "Anna Nowak",
    witnessAddress: "ul. Testowa 1, Warszawa",
    witnessFacts: "Może potwierdzić zdarzenie.",
  });
  assert.match(draft, /Jan Kowalski/);
  assert.match(draft, /Anna Nowak/);
  assert.match(draft, /Czytelny podpis/);
  assert.equal(buildFreeFormDraft(LIFE_TO_LAW_PROCEDURES["IP-DOC-001"], {}), null);
  const incomplete = buildFreeFormDraft(LIFE_TO_LAW_PROCEDURES["IP-PROC-001"], {
    fullName: "Jan Kowalski",
    caseNumber: "__UNKNOWN__",
  });
  assert.doesNotMatch(incomplete, /__UNKNOWN__/);
  assert.match(incomplete, /\[DO UZUPEŁNIENIA\]/);
});

test("filing proof must be an account-owned stored document", async () => {
  const [storageSource, interfaceSource] = await Promise.all([
    readFile(new URL("../db/life-to-law.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/konto/LifeToLaw.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(storageSource, /FROM intake_document_files/);
  assert.match(storageSource, /account_id = \? AND upload_status = 'stored' AND deleted = 0/);
  assert.match(interfaceSource, /submissionProof: selectedProofId/);
  assert.doesNotMatch(interfaceSource, /submissionProof: "saved"/);
});

test("filing dates and age are left for explicit confirmation", async () => {
  const source = await readFile(new URL("../lib/life-to-law-pdf.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /function today\(/);
  assert.doesNotMatch(source, /new Date\(\)\.toISOString\(\)\.slice/);
  assert.doesNotMatch(source, /getFullYear\(\).*birth\.year/);

  const draft = buildFreeFormDraft(LIFE_TO_LAW_PROCEDURES["IP-PROC-001"], {
    fullName: "Jan Kowalski",
    currentAddress: "ul. Testowa 1, Warszawa",
  });
  assert.match(draft, /\[DATA PODPISANIA\]/);
  assert.ok(LIFE_TO_LAW_PROCEDURES["IP-DOC-001"].questions.some((question) => question.id === "age"));
});

test("archived official files match the verified checksums", async () => {
  const expected = new Map([
    ["udsc-podreczniki-szkolne.docx", "e6cea86028f42e04257dc40df12de4217f192cbf4690d960d1a02861a1460b18"],
    ["udsc-social-assistance-forms.zip", "5632af3b3a69a9f3b113da74760aeb08b1093b4d3c099ebd6c5cbcad5aa2ec18"],
    ["udsc-tztc-application.doc", "ae4b3529bb893b0b3a88c7cbb3c7d2660911adf2c252216318af507afc8b514f"],
    ["udsc-tztc-completed-example.pdf", "b6b301cbe36a06c9ff204619adf67ecacc16416fa7d8c2ad524a2fd06cc2bff7"],
    ["udsc-tztc-photo-rules.pdf", "efd519fb29c48f81b60d79b23e7bd5f57ba3ca408aa1a96c887c6b965f6e0b4d"],
    ["udsc-wyprawka-szkolna.docx", "ff4942926f25e2fe3ceb6d1dbc7e6a9c84662c860bd731fa91d999c994aa1e59"],
    ["derived-tztc-layout.pdf", "e176a4a83ca1f2da1c4551beea736d8f521df190b20b684f259bd8b0e21b436f"],
    ["derived-wyprawka-layout.pdf", "09c87505f42ec76e09d4fcac835add7632bf62369956700796ee4377fcc5dc9c"],
    ["derived-podreczniki-layout.pdf", "171e3dbc72f58683b9746f6f5d47bd2616f2646331060c61e62197ecf0ff832c"],
    ["derived-social-single-en-layout.pdf", "7ede4b19f8b8aa28b12bb66c65f422630621920de189b95103da3dad9ccd1166"],
    ["derived-social-family-en-layout.pdf", "71d39e1fb6c06d6046dc747ab8fbee45cc49b809d1069cfdf6b95f8c07f725f0"],
    ["derived-social-minor-en-layout.pdf", "87ebd0e984b5534440869a1097d8d2a435f0f580c2a936430ffa8dc89cec6f79"],
  ]);
  for (const [name, checksum] of expected) {
    const bytes = await readFile(new URL(`../public/legal-forms/pl/international-protection/${name}`, import.meta.url));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), checksum, name);
  }
});

test("generated official PDFs preserve every page of their selected UdSC layout", async () => {
  const fontBytes = await readFile(new URL("../public/legal-forms/fonts/DejaVuSans.ttf", import.meta.url));
  const variants = [
    ["IP-DOC-001", { familyName: "КОВАЛЬ", givenNames: "ОЛЕНА", reason: "expired", birthDate: "1990-04-12" }],
    ["IP-EDU-001", { fullName: "ANNA ŻÓŁĆ", childName: "OLENA КОВАЛЬ", childSystemNumber: "123" }],
    ["IP-EDU-002", { fullName: "ANNA ŻÓŁĆ", childName: "OLENA КОВАЛЬ", childSystemNumber: "123", child3Name: "IRYNA КОВАЛЬ", child3SystemNumber: "789" }],
    ["IP-SOC-001", { household: "single", fullName: "OLENA КОВАЛЬ", birthDate: "1990-04-12" }],
    ["IP-SOC-001", { household: "family", fullName: "OLENA КОВАЛЬ", birthDate: "1990-04-12", familyMembers: "MARK КОВАЛЬ | 2012-05-03 | SYN | 123" }],
    ["IP-SOC-001", { household: "minor", fullName: "ANNA OPIEKUN", minorName: "OLENA КОВАЛЬ", minorBirthDate: "2012-05-03" }],
  ];
  for (const [procedureId, answers] of variants) {
    const session = {
      id: "00000000-0000-4000-8000-000000000099", version: 1, procedureId,
      status: "review", eventText: "test", answers, answerSources: {}, currentQuestion: 0,
      createdAt: "2026-08-12", updatedAt: "2026-08-12",
    };
    const template = lifeToLawPdfTemplate(session);
    assert.ok(template, `${procedureId} must select an official layout`);
    const templateBytes = await readFile(new URL(`../public${template.path}`, import.meta.url));
    const [source, output] = await Promise.all([
      PDFDocument.load(templateBytes),
      createLifeToLawPdf(session, { templateBytes, fontBytes }).then((bytes) => PDFDocument.load(bytes)),
    ]);
    assert.equal(output.getPageCount(), source.getPageCount(), `${procedureId}:${answers.household ?? "default"}`);
    assert.match(output.getTitle() ?? "", new RegExp(`^${procedureId}`));
  }
});

test("free-form procedures produce a standalone PDF instead of claiming an official form", async () => {
  const fontBytes = await readFile(new URL("../public/legal-forms/fonts/DejaVuSans.ttf", import.meta.url));
  const session = {
    id: "00000000-0000-4000-8000-000000000098", version: 1, procedureId: "IP-PROC-001",
    status: "review", eventText: "Przeprowadziłam się",
    answers: { fullName: "OLENA КОВАЛЬ", caseNumber: "DPU.123", oldAddress: "Stary adres", currentAddress: "Nowy adres", moveDate: "2026-08-01" },
    answerSources: {}, currentQuestion: 0, createdAt: "2026-08-12", updatedAt: "2026-08-12",
  };
  assert.equal(lifeToLawPdfTemplate(session), null);
  const output = await createLifeToLawPdf(session, { fontBytes }).then((bytes) => PDFDocument.load(bytes));
  assert.ok(output.getPageCount() >= 1);
  assert.match(output.getTitle() ?? "", /^IP-PROC-001/);
});
