import fontkit from "@pdf-lib/fontkit";
import { sha256 } from "@noble/hashes/sha2.js";
import { Zip, ZipPassThrough } from "fflate";
import { PDFDocument, type PDFFont, type PDFPage, rgb } from "pdf-lib";

const FIXED_ZIP_TIME = new Date("1980-01-01T00:00:00.000Z");
const A4 = { width: 595.28, height: 841.89 } as const;

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function sha256Bytes(value: Uint8Array) {
  return hex(sha256(value));
}

function cleanText(value: string, maximum: number) {
  const normalized = value.normalize("NFC").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  return normalized.slice(0, maximum);
}

function wrapLine(font: PDFFont, value: string, size: number, maximumWidth: number) {
  if (!value) return [""];
  const words = value.split(/\s+/u);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maximumWidth) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    if (font.widthOfTextAtSize(word, size) <= maximumWidth) {
      current = word;
      continue;
    }
    let fragment = "";
    for (const character of Array.from(word)) {
      const next = fragment + character;
      if (fragment && font.widthOfTextAtSize(next, size) > maximumWidth) {
        lines.push(fragment);
        fragment = character;
      } else {
        fragment = next;
      }
    }
    current = fragment;
  }
  if (current || !lines.length) lines.push(current);
  return lines;
}

function drawFooter(page: PDFPage, font: PDFFont, pageNumber: number) {
  const label = String(pageNumber);
  const size = 8;
  page.drawText(label, {
    x: (A4.width - font.widthOfTextAtSize(label, size)) / 2,
    y: 24,
    size,
    font,
    color: rgb(0.38, 0.41, 0.45),
  });
}

export async function createPortablePdf(input: {
  title: string;
  body: string;
  languageTag: string;
  createdAt: string;
  fontBytes: Uint8Array;
}) {
  const title = cleanText(input.title, 500) || "AzylGo";
  const body = cleanText(input.body, 1_500_000);
  const createdAt = new Date(input.createdAt);
  if (!Number.isFinite(createdAt.getTime()) || !/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(input.languageTag)) {
    throw new TypeError("INVALID_PDF_METADATA");
  }
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(input.fontBytes, { subset: true });
  pdf.setTitle("AzylGo export");
  pdf.setAuthor("AzylGo");
  pdf.setSubject("User-requested dossier export");
  pdf.setCreator("AzylGo deterministic export service");
  pdf.setProducer("AzylGo deterministic export service");
  pdf.setCreationDate(createdAt);
  pdf.setModificationDate(createdAt);
  pdf.setLanguage(input.languageTag);

  const margin = 54;
  const contentWidth = A4.width - (2 * margin);
  const bodySize = 10.5;
  const lineHeight = 15;
  let page = pdf.addPage([A4.width, A4.height]);
  let pageNumber = 1;
  let y = A4.height - margin;
  for (const line of wrapLine(font, title, 17, contentWidth)) {
    page.drawText(line, { x: margin, y, size: 17, font, color: rgb(0.08, 0.15, 0.24) });
    y -= 24;
  }
  y -= 10;
  const paragraphs = body.split("\n");
  for (const paragraph of paragraphs) {
    const lines = wrapLine(font, paragraph, bodySize, contentWidth);
    for (const line of lines) {
      if (y < 52) {
        drawFooter(page, font, pageNumber);
        page = pdf.addPage([A4.width, A4.height]);
        pageNumber += 1;
        y = A4.height - margin;
      }
      page.drawText(line, { x: margin, y, size: bodySize, font, color: rgb(0.1, 0.12, 0.15) });
      y -= lineHeight;
    }
    y -= 5;
  }
  drawFooter(page, font, pageNumber);
  return pdf.save({
    addDefaultPage: false,
    objectsPerTick: 50,
    useObjectStreams: false,
    updateFieldAppearances: false,
  });
}

export type ExportArchiveSource = {
  path: string;
  body: Uint8Array | ReadableStream<Uint8Array>;
  expectedSize: number;
  expectedSha256: string;
};

export function inspectByteStream(body: ReadableStream<Uint8Array>) {
  const hash = sha256.create();
  let sizeBytes = 0;
  let resolveCompletion: (value: { sizeBytes: number; sha256: string }) => void = () => undefined;
  let rejectCompletion: (error: unknown) => void = () => undefined;
  const completion = new Promise<{ sizeBytes: number; sha256: string }>((resolve, reject) => {
    resolveCompletion = resolve;
    rejectCompletion = reject;
  });
  const reader = body.getReader();
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          resolveCompletion({ sizeBytes, sha256: hex(hash.digest()) });
          return;
        }
        hash.update(value);
        sizeBytes += value.byteLength;
        controller.enqueue(value);
      } catch (error) {
        controller.error(error);
        rejectCompletion(error);
      }
    },
    async cancel(reason) {
      await reader.cancel(reason);
      rejectCompletion(reason);
    },
  });
  return { stream, completion };
}

export function createExportArchive(sources: readonly ExportArchiveSource[]) {
  const ordered = [...sources].sort((left, right) => left.path.localeCompare(right.path, "en"));
  if (!ordered.length || ordered.length > 1_001 || new Set(ordered.map((source) => source.path)).size !== ordered.length) {
    throw new TypeError("INVALID_ARCHIVE_SOURCES");
  }

  let resolveCompletion: (value: { sizeBytes: number; sha256: string }) => void = () => undefined;
  let rejectCompletion: (error: unknown) => void = () => undefined;
  const completion = new Promise<{ sizeBytes: number; sha256: string }>((resolve, reject) => {
    resolveCompletion = resolve;
    rejectCompletion = reject;
  });
  const archiveHash = sha256.create();
  let archiveSize = 0;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const zip = new Zip((error, chunk, final) => {
        if (error) {
          controller.error(error);
          rejectCompletion(error);
          return;
        }
        archiveHash.update(chunk);
        archiveSize += chunk.byteLength;
        controller.enqueue(chunk);
        if (final) {
          controller.close();
          resolveCompletion({ sizeBytes: archiveSize, sha256: hex(archiveHash.digest()) });
        }
      });

      void (async () => {
        try {
          for (const source of ordered) {
            if (
              !/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[\p{L}\p{N}_.()\- /]{1,240}$/u.test(source.path)
              || source.path.includes("\\")
              || !Number.isInteger(source.expectedSize)
              || source.expectedSize < 1
              || !/^[0-9a-f]{64}$/.test(source.expectedSha256)
            ) throw new TypeError("INVALID_ARCHIVE_SOURCE");
            const file = new ZipPassThrough(source.path);
            file.mtime = FIXED_ZIP_TIME;
            zip.add(file);
            const sourceHash = sha256.create();
            let sourceSize = 0;
            if (source.body instanceof Uint8Array) {
              sourceHash.update(source.body);
              sourceSize = source.body.byteLength;
              file.push(source.body, true);
            } else {
              const reader = source.body.getReader();
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                sourceHash.update(value);
                sourceSize += value.byteLength;
                file.push(value, false);
              }
              file.push(new Uint8Array(0), true);
            }
            if (sourceSize !== source.expectedSize || hex(sourceHash.digest()) !== source.expectedSha256) {
              throw new Error("ARCHIVE_SOURCE_INTEGRITY_MISMATCH");
            }
          }
          zip.end();
        } catch (error) {
          zip.terminate();
          controller.error(error);
          rejectCompletion(error);
        }
      })();
    },
  });
  return { stream, completion };
}
