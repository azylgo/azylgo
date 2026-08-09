from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

import pipeline  # noqa: E402
import server  # noqa: E402


class PipelineContractTests(unittest.TestCase):
    def test_page_size_parser_accepts_single_uniform_pdfinfo_shape(self) -> None:
        text = "Pages:          1\nPage size:      612 x 792 pts (letter)\n"
        self.assertEqual(pipeline._pdf_page_sizes(text, 1), [(612.0, 792.0)])

    def test_page_size_parser_requires_every_numbered_page(self) -> None:
        text = (
            "Pages:          2\n"
            "Page    1 size: 612 x 792 pts (letter)\n"
            "Page    2 size: 595.28 x 841.89 pts (A4)\n"
        )
        self.assertEqual(
            pipeline._pdf_page_sizes(text, 2),
            [(612.0, 792.0), (595.28, 841.89)],
        )
        with self.assertRaisesRegex(pipeline.PipelineOutcome, "PROCESSOR_ERROR"):
            pipeline._pdf_page_sizes("Pages: 2\nPage size: 612 x 792 pts\n", 2)

    def test_pdf_preflight_catches_an_oversized_later_page(self) -> None:
        pdfinfo = (
            "Pages:          2\n"
            "Page    1 size: 612 x 792 pts (letter)\n"
            "Page    2 size: 100000 x 100000 pts\n"
            "JavaScript:     no\n"
        ).encode()

        def fake_run(command, _work, _deadline, _timeout, _max_output=0):
            if command[0] == "qpdf" and "--requires-password" in command:
                return 2, b""
            if command[0] == "qpdf":
                return 0, b""
            if command[0] == "pdfinfo":
                self.assertIn("-box", command)
                self.assertIn("-f", command)
                self.assertIn("-l", command)
                return 0, pdfinfo
            raise AssertionError(command)

        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            source = work / "source.pdf"
            source.write_bytes(b"%PDF-1.7\n")
            with patch.object(pipeline, "_run", side_effect=fake_run):
                with self.assertRaises(pipeline.PipelineOutcome) as raised:
                    pipeline._pdf_preflight(
                        source,
                        work,
                        10**12,
                        max_pages=2_000,
                        dpi=300,
                        max_pixels=200_000_000,
                    )
        self.assertEqual(raised.exception.failure_code, "IMAGE_PIXEL_LIMIT")

    def test_utf16_offsets_match_javascript_for_supplementary_characters(self) -> None:
        tsv = (
            "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\t"
            "left\ttop\twidth\theight\tconf\ttext\n"
            "5\t1\t1\t1\t1\t1\t10\t20\t30\t40\t90\t??\n"
            "5\t1\t1\t1\t1\t2\t50\t20\t30\t40\t80\tA\n"
        ).encode("utf-8")
        text, confidence, boxes = pipeline._parse_tsv(tsv)
        self.assertEqual(text, "?? A")
        self.assertEqual(confidence, 8_500)
        self.assertEqual(boxes[0]["textLength"], 2)
        self.assertEqual(boxes[1]["textOffset"], 3)

    def test_empty_low_confidence_and_partial_results_are_manual(self) -> None:
        self.assertEqual(
            pipeline._automatic_outcome(0, 1, 0),
            ("MANUAL_REQUIRED", "EMPTY_EXTRACTION"),
        )
        self.assertEqual(
            pipeline._automatic_outcome(1, 0, 1),
            ("MANUAL_REQUIRED", "LOW_CONFIDENCE"),
        )
        self.assertEqual(
            pipeline._automatic_outcome(1, 1, 0),
            ("MANUAL_REQUIRED", "EMPTY_EXTRACTION"),
        )
        self.assertEqual(pipeline._automatic_outcome(1, 0, 0), ("AUTO_COMPLETE", "NONE"))

    def test_container_request_requires_authoritative_source_size(self) -> None:
        job = {
            "protocolVersion": 1,
            "jobId": "job_12345678",
            "runId": "run_12345678",
            "callbackToken": "a" * 40,
            "sourceUrl": "http://intake-source.internal/v1/jobs/job_12345678/source",
            "sourceSizeBytes": 123,
            "pageResultUrl": "http://intake-results.internal/v1/jobs/job_12345678/runs/run_12345678/pages",
            "finishUrl": "http://intake-results.internal/v1/jobs/job_12345678/runs/run_12345678/finish",
            "primaryOcr": ["pol", "eng"],
            "retryOcr": ["pol", "eng"],
            "limits": {
                "maxImagePixels": 200_000_000,
                "maxPdfPages": 2_000,
                "renderDpi": 300,
                "pageTimeoutSeconds": 180,
                "jobTimeoutSeconds": 2_700,
            },
        }
        self.assertEqual(server.parse_job(job)["sourceSizeBytes"], 123)
        with self.assertRaises(ValueError):
            server.parse_job({**job, "sourceSizeBytes": True})
        without_size = dict(job)
        del without_size["sourceSizeBytes"]
        with self.assertRaises(ValueError):
            server.parse_job(without_size)


if __name__ == "__main__":
    unittest.main()
