import path from "node:path";

export type DetectionSource = "content-disposition" | "magic-bytes" | "content-type" | null;

export interface FileDetectionResult {
  fileNameFromHeader: string | null;
  extension: string | null;
  detectedBy: DetectionSource;
}

const CONTENT_TYPE_TO_EXT: Record<string, string> = {
  "application/pdf": ".pdf",
  "application/zip": ".zip",
  "application/x-zip-compressed": ".zip",
  "application/x-rar-compressed": ".rar",
  "application/vnd.rar": ".rar",
  "application/x-7z-compressed": ".7z",
  "application/gzip": ".gz",
  "application/msword": ".doc",
  "application/vnd.ms-excel": ".xls",
  "application/vnd.ms-powerpoint": ".ppt",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "application/json": ".json",
  "text/plain": ".txt",
  "text/html": ".html",
  "text/csv": ".csv",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/bmp": ".bmp",
  "image/svg+xml": ".svg",
};

export function parseContentDispositionFilename(header: string | null | undefined): string | null {
  if (!header) return null;

  // RFC 5987: filename*=UTF-8''encoded%20name.pdf
  const extMatch = /filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i.exec(header);
  if (extMatch?.[1]) {
    const raw = extMatch[1].trim().replace(/^"(.*)"$/, "$1");
    try {
      const decoded = decodeURIComponent(raw);
      if (decoded.trim()) return path.basename(decoded.trim());
    } catch {
      if (raw.trim()) return path.basename(raw.trim());
    }
  }

  // Standard: filename="example.pdf" or filename=example.pdf
  const stdMatch = /filename\s*=\s*(?:"([^"]+)"|([^;\r\n]+))/i.exec(header);
  const candidate = (stdMatch?.[1] ?? stdMatch?.[2])?.trim();
  if (candidate) {
    return path.basename(candidate);
  }

  return null;
}

function startsWithBytes(buffer: Buffer, bytes: number[]): boolean {
  if (buffer.length < bytes.length) return false;
  for (let i = 0; i < bytes.length; i++) {
    if (buffer[i] !== bytes[i]) return false;
  }
  return true;
}

export function detectExtensionFromMagicBytes(buffer: Buffer): string | null {
  if (buffer.length < 4) return null;

  // PDF: %PDF-
  if (startsWithBytes(buffer, [0x25, 0x50, 0x44, 0x46, 0x2d])) return ".pdf";

  // PNG
  if (startsWithBytes(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return ".png";

  // JPEG
  if (startsWithBytes(buffer, [0xff, 0xd8, 0xff])) return ".jpg";

  // GIF87a / GIF89a
  if (
    startsWithBytes(buffer, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
    startsWithBytes(buffer, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  ) {
    return ".gif";
  }

  // WebP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    startsWithBytes(buffer, [0x52, 0x49, 0x46, 0x46]) &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return ".webp";
  }

  // BMP
  if (startsWithBytes(buffer, [0x42, 0x4d])) return ".bmp";

  // RAR (v4 and v5)
  if (startsWithBytes(buffer, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])) return ".rar";

  // 7z
  if (startsWithBytes(buffer, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return ".7z";

  // GZIP
  if (startsWithBytes(buffer, [0x1f, 0x8b])) return ".gz";

  // ZIP / OOXML (docx, pptx, xlsx)
  if (
    startsWithBytes(buffer, [0x50, 0x4b, 0x03, 0x04]) ||
    startsWithBytes(buffer, [0x50, 0x4b, 0x05, 0x06]) ||
    startsWithBytes(buffer, [0x50, 0x4b, 0x07, 0x08])
  ) {
    // ZIP entry filenames live uncompressed in local headers & central directory.
    // Inspect first 64 KB + last 64 KB so even large presentations/docs are recognized fast.
    const head = buffer.subarray(0, Math.min(buffer.length, 65_536)).toString("latin1");
    const tail =
      buffer.length > 65_536
        ? buffer.subarray(Math.max(0, buffer.length - 65_536)).toString("latin1")
        : "";
    const text = head + "\n" + tail;

    if (text.includes("ppt/")) return ".pptx";
    if (text.includes("word/")) return ".docx";
    if (text.includes("xl/")) return ".xlsx";
    return ".zip";
  }

  return null;
}

export function detectExtensionFromContentType(contentType: string | null | undefined): string | null {
  if (!contentType) return null;
  const mime = contentType.split(";")[0]?.trim().toLowerCase();
  if (!mime || mime === "application/octet-stream") return null;
  return CONTENT_TYPE_TO_EXT[mime] ?? null;
}

export function detectFileInfo(
  buffer: Buffer,
  contentDisposition?: string | null,
  contentType?: string | null
): FileDetectionResult {
  const fileNameFromHeader = parseContentDispositionFilename(contentDisposition);
  if (fileNameFromHeader) {
    const headerExt = path.extname(fileNameFromHeader).toLowerCase();
    if (headerExt && headerExt.length <= 10) {
      return {
        fileNameFromHeader,
        extension: headerExt,
        detectedBy: "content-disposition",
      };
    }
  }

  const magicExt = detectExtensionFromMagicBytes(buffer);
  if (magicExt) {
    return {
      fileNameFromHeader,
      extension: magicExt,
      detectedBy: "magic-bytes",
    };
  }

  const mimeExt = detectExtensionFromContentType(contentType);
  if (mimeExt) {
    return {
      fileNameFromHeader,
      extension: mimeExt,
      detectedBy: "content-type",
    };
  }

  return {
    fileNameFromHeader,
    extension: null,
    detectedBy: null,
  };
}
