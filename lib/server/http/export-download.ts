import { DossierError } from "../../../db/dossier/errors";

export type ByteRange = { offset: number; length: number };

export function parseSingleByteRange(value: string | null, size: number): ByteRange | undefined {
  if (!value) return undefined;
  if (!Number.isInteger(size) || size < 1) throw new TypeError("size must be a positive integer");
  const match = value.match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2])) {
    throw new DossierError("BAD_REQUEST", "The requested byte range is invalid.", 416);
  }
  const startText = match[1];
  const endText = match[2];
  if (!startText) {
    const suffix = Number(endText);
    if (!Number.isSafeInteger(suffix) || suffix < 1) {
      throw new DossierError("BAD_REQUEST", "The requested byte range is invalid.", 416);
    }
    const length = Math.min(suffix, size);
    return { offset: size - length, length };
  }
  const offset = Number(startText);
  const requestedEnd = endText ? Number(endText) : size - 1;
  if (
    !Number.isSafeInteger(offset)
    || !Number.isSafeInteger(requestedEnd)
    || offset < 0
    || offset >= size
    || requestedEnd < offset
  ) {
    throw new DossierError("BAD_REQUEST", "The requested byte range is outside the export.", 416);
  }
  const end = Math.min(requestedEnd, size - 1);
  return { offset, length: end - offset + 1 };
}

export function exportDownloadName(kind: string) {
  const names: Record<string, string> = {
    case_bundle: "azylgo-case-bundle.zip",
    document_pdf: "azylgo-document.pdf",
    draft_pdf: "azylgo-draft.pdf",
    data_portability: "azylgo-data-portability.zip",
  };
  const result = names[kind];
  if (!result) throw new DossierError("INTEGRITY_CHECK_FAILED", "The export type is invalid.", 500);
  return result;
}
