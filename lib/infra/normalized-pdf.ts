import { sha256 } from "@noble/hashes/sha2.js";

const PNG_SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const ASCII = new TextEncoder();
const A4_PORTRAIT = { width: 595.28, height: 841.89 } as const;
const A4_LANDSCAPE = { width: 841.89, height: 595.28 } as const;
const MAX_PAGE_PIXELS = 20_000_000;
const MAX_OUTPUT_BYTES = 96_000_000;
const STREAM_CHUNK_BYTES = 1_048_576;

export type NormalizedPdfSourcePage = {
  pageVersionId: string;
  bytes: Uint8Array;
  contentType: "image/jpeg" | "image/png";
  widthPx: number;
  heightPx: number;
};

export type NormalizedPdfArtifact = {
  sizeBytes: number;
  sha256: string;
  sha256Bytes: Uint8Array;
  stream(): ReadableStream<Uint8Array>;
  dispose(): void;
};

export class NormalizedPdfImageError extends Error {
  constructor(readonly code: "IMAGE_INVALID" | "IMAGE_DIMENSION_MISMATCH" | "IMAGE_TOO_LARGE") {
    super(code);
    this.name = "NormalizedPdfImageError";
  }
}

type PdfImage = {
  width: number;
  height: number;
  dictionary: string;
  payload: readonly Uint8Array[];
  payloadLength: number;
};

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function equalBytes(left: Uint8Array, right: Uint8Array) {
  if (left.byteLength !== right.byteLength) return false;
  let mismatch = 0;
  for (let index = 0; index < left.byteLength; index += 1) mismatch |= left[index] ^ right[index];
  return mismatch === 0;
}

function splitChunks(bytes: Uint8Array) {
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += STREAM_CHUNK_BYTES) {
    chunks.push(bytes.subarray(offset, Math.min(bytes.byteLength, offset + STREAM_CHUNK_BYTES)));
  }
  return chunks;
}

function u32(bytes: Uint8Array, offset: number) {
  return new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, false);
}

const CRC32_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  let state = value;
  for (let bit = 0; bit < 8; bit += 1) state = (state >>> 1) ^ ((state & 1) ? 0xedb88320 : 0);
  return state >>> 0;
});

function pngCrc(typeAndData: Uint8Array) {
  let state = 0xffffffff;
  for (const byte of typeAndData) state = CRC32_TABLE[(state ^ byte) & 0xff] ^ (state >>> 8);
  return (state ^ 0xffffffff) >>> 0;
}

async function validatePngDeflate(
  payload: readonly Uint8Array[],
  width: number,
  height: number,
  colors: number,
) {
  const rowBytes = (width * colors) + 1;
  const expectedBytes = rowBytes * height;
  if (!Number.isSafeInteger(expectedBytes) || expectedBytes < 1 || width * height > MAX_PAGE_PIXELS) {
    throw new NormalizedPdfImageError("IMAGE_TOO_LARGE");
  }
  const decompressor = new DecompressionStream("deflate");
  const writer = decompressor.writable.getWriter();
  const write = (async () => {
    for (const chunk of payload) {
      const copy = new Uint8Array(chunk.byteLength);
      copy.set(chunk);
      await writer.write(copy.buffer);
    }
    await writer.close();
  })();
  let total = 0;
  try {
    const reader = decompressor.readable.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      for (let index = 0; index < value.byteLength; index += 1) {
        if ((total % rowBytes) === 0 && value[index] > 4) {
          await reader.cancel();
          throw new NormalizedPdfImageError("IMAGE_INVALID");
        }
        total += 1;
        if (total > expectedBytes) {
          await reader.cancel();
          throw new NormalizedPdfImageError("IMAGE_INVALID");
        }
      }
    }
    await write;
  } catch (error) {
    await writer.abort().catch(() => undefined);
    await write.catch(() => undefined);
    if (error instanceof NormalizedPdfImageError) throw error;
    throw new NormalizedPdfImageError("IMAGE_INVALID");
  }
  if (total !== expectedBytes) throw new NormalizedPdfImageError("IMAGE_INVALID");
}

async function pngImage(page: NormalizedPdfSourcePage): Promise<PdfImage> {
  const bytes = page.bytes;
  if (bytes.byteLength < 45 || !equalBytes(bytes.subarray(0, 8), PNG_SIGNATURE)) {
    throw new NormalizedPdfImageError("IMAGE_INVALID");
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let colors = 0;
  let sawHeader = false;
  let sawData = false;
  let sawEnd = false;
  let dataEnded = false;
  const compressed: Uint8Array[] = [];
  while (offset < bytes.byteLength) {
    if (offset + 12 > bytes.byteLength) throw new NormalizedPdfImageError("IMAGE_INVALID");
    const length = u32(bytes, offset);
    if (length > bytes.byteLength - offset - 12) throw new NormalizedPdfImageError("IMAGE_INVALID");
    const typeStart = offset + 4;
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const type = String.fromCharCode(...bytes.subarray(typeStart, dataStart));
    if (pngCrc(bytes.subarray(typeStart, dataEnd)) !== u32(bytes, dataEnd)) {
      throw new NormalizedPdfImageError("IMAGE_INVALID");
    }
    if (!sawHeader && type !== "IHDR") throw new NormalizedPdfImageError("IMAGE_INVALID");
    if (type === "IHDR") {
      if (sawHeader || length !== 13) throw new NormalizedPdfImageError("IMAGE_INVALID");
      sawHeader = true;
      width = u32(bytes, dataStart);
      height = u32(bytes, dataStart + 4);
      const bitDepth = bytes[dataStart + 8];
      const colorType = bytes[dataStart + 9];
      const compression = bytes[dataStart + 10];
      const filter = bytes[dataStart + 11];
      const interlace = bytes[dataStart + 12];
      if (bitDepth !== 8 || !new Set([0, 2]).has(colorType)
        || compression !== 0 || filter !== 0 || interlace !== 0) {
        throw new NormalizedPdfImageError("IMAGE_INVALID");
      }
      colors = colorType === 2 ? 3 : 1;
    } else if (type === "IDAT") {
      if (!sawHeader || dataEnded || !length) throw new NormalizedPdfImageError("IMAGE_INVALID");
      sawData = true;
      compressed.push(...splitChunks(bytes.subarray(dataStart, dataEnd)));
    } else {
      if (sawData) dataEnded = true;
      if (type === "IEND") {
        if (length !== 0 || sawEnd) throw new NormalizedPdfImageError("IMAGE_INVALID");
        sawEnd = true;
      } else if (type === "tRNS" || (type.charCodeAt(0) & 32) === 0) {
        throw new NormalizedPdfImageError("IMAGE_INVALID");
      }
    }
    offset = dataEnd + 4;
    if (sawEnd && offset !== bytes.byteLength) throw new NormalizedPdfImageError("IMAGE_INVALID");
  }
  if (!sawHeader || !sawData || !sawEnd || width < 1 || height < 1) {
    throw new NormalizedPdfImageError("IMAGE_INVALID");
  }
  if (width !== page.widthPx || height !== page.heightPx) {
    throw new NormalizedPdfImageError("IMAGE_DIMENSION_MISMATCH");
  }
  await validatePngDeflate(compressed, width, height, colors);
  const payloadLength = compressed.reduce((total, chunk) => total + chunk.byteLength, 0);
  const colorSpace = colors === 3 ? "/DeviceRGB" : "/DeviceGray";
  return {
    width,
    height,
    payload: compressed,
    payloadLength,
    dictionary: `/ColorSpace ${colorSpace} /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors ${colors} /BitsPerComponent 8 /Columns ${width} >>`,
  };
}

// PDF DCTDecode interoperates reliably with the common 8-bit sequential and progressive JPEG frames.
const JPEG_START_OF_FRAME = new Set([0xc0, 0xc1, 0xc2]);

function jpegImage(page: NormalizedPdfSourcePage): PdfImage {
  const bytes = page.bytes;
  if (bytes.byteLength < 16 || bytes[0] !== 0xff || bytes[1] !== 0xd8
    || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) {
    throw new NormalizedPdfImageError("IMAGE_INVALID");
  }
  let offset = 2;
  let width = 0;
  let height = 0;
  let components = 0;
  let sawScan = false;
  while (offset < bytes.byteLength - 2) {
    if (bytes[offset] !== 0xff) throw new NormalizedPdfImageError("IMAGE_INVALID");
    while (offset < bytes.byteLength && bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset];
    offset += 1;
    if (marker === 0xda) {
      if (offset + 2 > bytes.byteLength) throw new NormalizedPdfImageError("IMAGE_INVALID");
      const length = (bytes[offset] << 8) | bytes[offset + 1];
      if (length < 2 || offset + length > bytes.byteLength - 2) throw new NormalizedPdfImageError("IMAGE_INVALID");
      sawScan = true;
      break;
    }
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.byteLength) throw new NormalizedPdfImageError("IMAGE_INVALID");
    const length = (bytes[offset] << 8) | bytes[offset + 1];
    if (length < 2 || offset + length > bytes.byteLength) throw new NormalizedPdfImageError("IMAGE_INVALID");
    if (JPEG_START_OF_FRAME.has(marker)) {
      if (length < 8 || width || bytes[offset + 2] !== 8) throw new NormalizedPdfImageError("IMAGE_INVALID");
      height = (bytes[offset + 3] << 8) | bytes[offset + 4];
      width = (bytes[offset + 5] << 8) | bytes[offset + 6];
      components = bytes[offset + 7];
    }
    offset += length;
  }
  if (!sawScan || width < 1 || height < 1 || !new Set([1, 3]).has(components)) {
    throw new NormalizedPdfImageError("IMAGE_INVALID");
  }
  if (width !== page.widthPx || height !== page.heightPx) {
    throw new NormalizedPdfImageError("IMAGE_DIMENSION_MISMATCH");
  }
  if (width * height > MAX_PAGE_PIXELS) throw new NormalizedPdfImageError("IMAGE_TOO_LARGE");
  const payload = splitChunks(bytes);
  return {
    width,
    height,
    payload,
    payloadLength: bytes.byteLength,
    dictionary: `/ColorSpace ${components === 3 ? "/DeviceRGB" : "/DeviceGray"} /BitsPerComponent 8 /Filter /DCTDecode`,
  };
}

async function pdfImage(page: NormalizedPdfSourcePage) {
  return page.contentType === "image/png" ? pngImage(page) : jpegImage(page);
}

function number(value: number) {
  return value.toFixed(4).replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
}

function pageGeometry(image: PdfImage) {
  const media = image.width > image.height ? A4_LANDSCAPE : A4_PORTRAIT;
  const scale = Math.min(media.width / image.width, media.height / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  return {
    media,
    width,
    height,
    x: (media.width - width) / 2,
    y: (media.height - height) / 2,
  };
}

export async function createDeterministicNormalizedPdf(
  pages: readonly NormalizedPdfSourcePage[],
): Promise<NormalizedPdfArtifact> {
  if (pages.length < 1 || pages.length > 500) throw new NormalizedPdfImageError("IMAGE_INVALID");
  if (new Set(pages.map((page) => page.pageVersionId)).size !== pages.length) {
    throw new NormalizedPdfImageError("IMAGE_INVALID");
  }
  const images: PdfImage[] = [];
  for (const page of pages) images.push(await pdfImage(page));

  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let size = 0;
  const push = (value: string | Uint8Array) => {
    const bytes = typeof value === "string" ? ASCII.encode(value) : value;
    chunks.push(bytes);
    size += bytes.byteLength;
    if (size > MAX_OUTPUT_BYTES) throw new NormalizedPdfImageError("IMAGE_TOO_LARGE");
  };
  const object = (id: number, write: () => void) => {
    offsets[id] = size;
    push(`${id} 0 obj\n`);
    write();
    push("endobj\n");
  };

  push("%PDF-1.7\n%AZYLGO\n");
  object(1, () => push("<< /Type /Catalog /Pages 2 0 R >>\n"));
  object(2, () => {
    const kids = images.map((_, index) => `${3 + (index * 3)} 0 R`).join(" ");
    push(`<< /Type /Pages /Count ${images.length} /Kids [${kids}] >>\n`);
  });
  images.forEach((image, index) => {
    const pageObject = 3 + (index * 3);
    const imageObject = pageObject + 1;
    const contentObject = pageObject + 2;
    const geometry = pageGeometry(image);
    object(pageObject, () => push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${number(geometry.media.width)} ${number(geometry.media.height)}] /Resources << /XObject << /Im0 ${imageObject} 0 R >> >> /Contents ${contentObject} 0 R >>\n`,
    ));
    object(imageObject, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} ${image.dictionary} /Length ${image.payloadLength} >>\nstream\n`);
      for (const payload of image.payload) push(payload);
      push("\nendstream\n");
    });
    const content = `q\n${number(geometry.width)} 0 0 ${number(geometry.height)} ${number(geometry.x)} ${number(geometry.y)} cm\n/Im0 Do\nQ\n`;
    const contentBytes = ASCII.encode(content);
    object(contentObject, () => {
      push(`<< /Length ${contentBytes.byteLength} >>\nstream\n`);
      push(contentBytes);
      push("endstream\n");
    });
  });
  const xrefOffset = size;
  const objectCount = 2 + (images.length * 3);
  push(`xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`);
  for (let id = 1; id <= objectCount; id += 1) {
    push(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  }
  push(`trailer\n<< /Size ${objectCount + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const hash = sha256.create();
  for (const chunk of chunks) hash.update(chunk);
  const digest = hash.digest();
  return {
    sizeBytes: size,
    sha256: hex(digest),
    sha256Bytes: digest,
    stream() {
      let index = 0;
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          if (index >= chunks.length) {
            controller.close();
            return;
          }
          controller.enqueue(chunks[index]);
          index += 1;
        },
      });
    },
    dispose() {
      for (const page of pages) page.bytes.fill(0);
    },
  };
}
