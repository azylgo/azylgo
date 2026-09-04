from __future__ import annotations

import hashlib
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

GPU_SUPERVISOR_PATH = Path(__file__).parents[2] / "gpu-supervisor"
if str(GPU_SUPERVISOR_PATH) not in sys.path:
    sys.path.insert(0, str(GPU_SUPERVISOR_PATH))

import harmony_vocab


class HarmonyVocabTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.directory = Path(self.temporary.name) / "encodings"
        self.directory.mkdir()
        self.contents = b"synthetic-offline-harmony-vocabulary\n"
        self.encoding = self.directory / harmony_vocab.HARMONY_VOCAB_NAME
        self.encoding.write_bytes(self.contents)

    def _identity(self):
        return mock.patch.multiple(
            harmony_vocab,
            HARMONY_VOCAB_SIZE_BYTES=len(self.contents),
            HARMONY_VOCAB_SHA256=hashlib.sha256(self.contents).hexdigest(),
        )

    def test_exact_local_vocabulary_is_accepted(self) -> None:
        with self._identity():
            self.assertEqual(
                harmony_vocab.verified_harmony_encoding_base(self.directory),
                self.directory,
            )

    def test_missing_wrong_size_and_wrong_digest_fail_closed(self) -> None:
        self.encoding.unlink()
        with self._identity(), self.assertRaisesRegex(
            harmony_vocab.HarmonyVocabError,
            "HARMONY_VOCAB_IDENTITY_INVALID",
        ):
            harmony_vocab.verified_harmony_encoding_base(self.directory)

        self.encoding.write_bytes(self.contents + b"x")
        with self._identity(), self.assertRaisesRegex(
            harmony_vocab.HarmonyVocabError,
            "HARMONY_VOCAB_SIZE_MISMATCH",
        ):
            harmony_vocab.verified_harmony_encoding_base(self.directory)

        self.encoding.write_bytes(b"x" * len(self.contents))
        with self._identity(), self.assertRaisesRegex(
            harmony_vocab.HarmonyVocabError,
            "HARMONY_VOCAB_DIGEST_MISMATCH",
        ):
            harmony_vocab.verified_harmony_encoding_base(self.directory)


if __name__ == "__main__":
    unittest.main()
