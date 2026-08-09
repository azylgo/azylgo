import assert from "node:assert/strict";
import test from "node:test";
import {
  INTAKE_PROCESSING_JOB_TIMEOUT_SECONDS,
  INTAKE_PROCESSING_LOW_CONFIDENCE_BPS,
  INTAKE_PROCESSING_MAX_IMAGE_PIXELS,
  INTAKE_PROCESSING_MAX_PDF_PAGES,
  INTAKE_PROCESSING_MAX_RUNS,
  INTAKE_PROCESSING_OCR_PACKS,
  INTAKE_PROCESSING_RENDER_DPI,
  IntakeProcessingContractError,
  intakeProcessingOcrPlan,
  isExactIntakeProcessingSchedulerArmPayload,
  parseIntakeProcessingFinish,
  parseIntakeProcessingPageCandidate,
  parseIntakeProcessingWake,
} from "../lib/intake-processing.ts";

const checksum = "0".repeat(64);
const basePage = {
  jobId: "job_12345678",
  runId: "run_12345678",
  pageNumber: 1,
  status: "OCR_PRIMARY",
  text: "A??B",
  confidenceBps: 9_000,
  language: "pol",
  engine: "tesseract-5",
  checksumSha256: checksum,
  boxes: [{ x: 1, y: 2, width: 3, height: 4, textOffset: 1, textLength: 2 }],
};

test("processing limits and installed OCR packs are the reviewed bounded values", () => {
  assert.deepEqual(
    [
      INTAKE_PROCESSING_MAX_IMAGE_PIXELS,
      INTAKE_PROCESSING_MAX_PDF_PAGES,
      INTAKE_PROCESSING_RENDER_DPI,
      INTAKE_PROCESSING_JOB_TIMEOUT_SECONDS,
      INTAKE_PROCESSING_LOW_CONFIDENCE_BPS,
      INTAKE_PROCESSING_MAX_RUNS,
    ],
    [200_000_000, 2_000, 300, 2_700, 7_000, 3],
  );
  assert.deepEqual(INTAKE_PROCESSING_OCR_PACKS, [
    "pol", "eng", "ukr", "rus", "bel", "fra", "ara", "fas", "pus", "urd", "som", "amh",
  ]);
});

test("generic OCR starts pol+eng and retries only with the selected supported language", () => {
  assert.deepEqual(intakeProcessingOcrPlan("uk"), {
    locale: "uk",
    primary: ["pol", "eng"],
    retry: ["pol", "ukr"],
  });
  assert.deepEqual(intakeProcessingOcrPlan("fa-AF").retry, ["pol", "fas"]);
  assert.deepEqual(intakeProcessingOcrPlan("pl").retry, ["pol", "eng"]);
  assert.deepEqual(intakeProcessingOcrPlan("not-a-locale"), {
    locale: "en",
    primary: ["pol", "eng"],
    retry: ["pol", "eng"],
  });
});

test("wake and scheduler-arm contracts reject extra or malformed fields", () => {
  assert.deepEqual(parseIntakeProcessingWake({
    protocolVersion: 1,
    jobId: "job_12345678",
  }), {
    protocolVersion: 1,
    jobId: "job_12345678",
  });
  assert.throws(
    () => parseIntakeProcessingWake({
      protocolVersion: 1,
      jobId: "job_12345678",
      accountId: "account-secret",
    }),
    IntakeProcessingContractError,
  );
  assert.equal(isExactIntakeProcessingSchedulerArmPayload({
    code: "ARMED",
    jurisdiction: "eu",
    alarmScheduled: true,
  }), true);
  assert.equal(isExactIntakeProcessingSchedulerArmPayload({
    code: "ARMED",
    jurisdiction: "eu",
    alarmScheduled: true,
    extra: true,
  }), false);
  assert.equal(isExactIntakeProcessingSchedulerArmPayload({
    code: "ARMED",
    jurisdiction: "us",
    alarmScheduled: true,
  }), false);
});

test("page boxes use JavaScript UTF-16 offsets and legal/classification fields are forbidden", () => {
  assert.deepEqual(parseIntakeProcessingPageCandidate(basePage).boxes[0], basePage.boxes[0]);
  assert.throws(
    () => parseIntakeProcessingPageCandidate({
      ...basePage,
      boxes: [{ ...basePage.boxes[0], textOffset: 3, textLength: 2 }],
    }),
    IntakeProcessingContractError,
  );
  for (const forbidden of ["documentType", "legalStage", "verifiedFacts"]) {
    assert.throws(
      () => parseIntakeProcessingPageCandidate({ ...basePage, [forbidden]: "unsafe" }),
      IntakeProcessingContractError,
    );
  }
});

test("finish outcomes are exact and cannot call an automatic result a failure or vice versa", () => {
  assert.deepEqual(parseIntakeProcessingFinish({
    jobId: "job_12345678",
    runId: "run_12345678",
    outcome: "AUTO_COMPLETE",
    failureCode: "NONE",
  }).outcome, "AUTO_COMPLETE");
  assert.throws(() => parseIntakeProcessingFinish({
    jobId: "job_12345678",
    runId: "run_12345678",
    outcome: "AUTO_COMPLETE",
    failureCode: "LOW_CONFIDENCE",
  }), IntakeProcessingContractError);
  assert.throws(() => parseIntakeProcessingFinish({
    jobId: "job_12345678",
    runId: "run_12345678",
    outcome: "MANUAL_REQUIRED",
    failureCode: "NONE",
  }), IntakeProcessingContractError);
});
