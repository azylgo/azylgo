"""Fail-closed identity check for the offline OpenAI Harmony vocabulary."""

from __future__ import annotations

import hashlib
import stat
from pathlib import Path


HARMONY_VOCAB_NAME = "o200k_base.tiktoken"
HARMONY_VOCAB_SIZE_BYTES = 3_613_922
HARMONY_VOCAB_SHA256 = "446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d"
TIKTOKEN_ENCODINGS_DIRECTORY = Path("/opt/azylgo/tiktoken-encodings")


class HarmonyVocabError(RuntimeError):
    """A stable, content-free Harmony vocabulary failure."""

    def __init__(self, code: str) -> None:
        self.code = code
        super().__init__(code)


def verified_harmony_encoding_base(directory: Path | None = None) -> Path:
    """Return the fixed local encoding directory only after exact verification."""

    base = TIKTOKEN_ENCODINGS_DIRECTORY if directory is None else Path(directory)
    encoding = base / HARMONY_VOCAB_NAME
    try:
        base_details = base.lstat()
        encoding_details = encoding.lstat()
    except OSError as error:
        raise HarmonyVocabError("HARMONY_VOCAB_IDENTITY_INVALID") from error
    if not stat.S_ISDIR(base_details.st_mode) or not stat.S_ISREG(encoding_details.st_mode):
        raise HarmonyVocabError("HARMONY_VOCAB_IDENTITY_INVALID")
    if encoding_details.st_size != HARMONY_VOCAB_SIZE_BYTES:
        raise HarmonyVocabError("HARMONY_VOCAB_SIZE_MISMATCH")
    digest = hashlib.sha256()
    try:
        with encoding.open("rb") as source:
            while chunk := source.read(1024 * 1024):
                digest.update(chunk)
    except OSError as error:
        raise HarmonyVocabError("HARMONY_VOCAB_IDENTITY_INVALID") from error
    if digest.hexdigest() != HARMONY_VOCAB_SHA256:
        raise HarmonyVocabError("HARMONY_VOCAB_DIGEST_MISMATCH")
    return base
