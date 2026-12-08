import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";
import jsQR from "jsqr";
import { PNG } from "pngjs";

export interface DocxValidationResult {
  valid: boolean;
  errors: string[];
  hasContentTypes: boolean;
  hasRootRels: boolean;
  hasDocumentXml: boolean;
  hasStylesXml: boolean;
  hasVbaMacro: boolean;
  hasBidiMarkers: boolean;
  nativeTables: number;
  totalTableRows: number;
  dataRowsCount: number;
  cantSplitRows: number;
  dataRowsWithCantSplit: number;
  imageCount: number;
  decodedQr: string[];
  plainText: string;
  documentXml: string;
}

export interface PdfInspectionResult {
  pages: number;
  pageDimensions: Array<{ width: number; height: number }>;
  allA4: boolean;
  allWithinPrintableBounds: boolean;
  outOfBoundsSamples: string[];
  extractedText: string;
  pageTexts: string[];
  arabicLetters: number;
  imageListOutput: string;
  imageCount: number;
  renderedPagePngs: string[];
  decodedQrByPage: Array<{ page: number; url: string }>;
}

export function resolvePopplerBinDir(): string | null {
  const exe = process.platform === "win32" ? "pdftotext.exe" : "pdftotext";
  const candidates = [
    path.resolve("qa-artifacts/local-tools/poppler/poppler-26.09.0/Library/bin"),
    path.resolve("../core-acceptance/qa-artifacts/local-tools/poppler/poppler-26.09.0/Library/bin"),
    path.resolve("../../.worktrees/core-acceptance/qa-artifacts/local-tools/poppler/poppler-26.09.0/Library/bin"),
  ];
  for (const dir of candidates) {
    if (existsSync(path.join(dir, exe))) return dir;
  }
  const envPath = process.env.PATH ?? "";
  for (const segment of envPath.split(path.delimiter).filter(Boolean)) {
    if (existsSync(path.join(segment, exe))) return segment;
  }
  return null;
}

function popplerBinary(name: "pdfinfo" | "pdftotext" | "pdfimages" | "pdftoppm"): string {
  const dir = resolvePopplerBinDir();
  const suffix = process.platform === "win32" ? ".exe" : "";
  if (dir) return path.join(dir, `${name}${suffix}`);
  return `${name}${suffix}`;
}

export function decodeQrPng(bytes: Buffer): string | null {
  try {
    const png = PNG.sync.read(bytes);
    return jsQR(new Uint8ClampedArray(png.data), png.width, png.height, { inversionAttempts: "dontInvert" })?.data ?? null;
  } catch {
    return null;
  }
}

export function plainXml(value: string): string {
  return value
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

const BIDI_CONTROL_RE = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const ARABIC_DIACRITICS_RE = /[\u064b-\u065f\u0670]/g;

export function comparableWordText(value: string): string {
  return value
    .normalize("NFKC")
    .replace(BIDI_CONTROL_RE, "")
    .replace(ARABIC_DIACRITICS_RE, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function comparableText(value: string): string {
  return comparableWordText(value).replace(/ /g, "");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildScriptBoundaryRegex(wordToken: string): RegExp | null {
  const parts = wordToken.split(" ").filter(Boolean);
  if (parts.length < 2) return null;
  let pattern = escapeRegExp(parts[0]!);
  for (let i = 1; i < parts.length; i += 1) {
    const prev = parts[i - 1]!;
    const curr = parts[i]!;
    const prevLast = prev[prev.length - 1] ?? "";
    const currFirst = curr[0] ?? "";
    const isScriptTransition =
      (/[A-Za-z0-9]/.test(prevLast) && /[\u0621-\u064a]/.test(currFirst)) ||
      (/[\u0621-\u064a]/.test(prevLast) && /[A-Za-z0-9]/.test(currFirst));
    pattern += (isScriptTransition ? "\\s*" : "\\s+") + escapeRegExp(curr);
  }
  return new RegExp(pattern);
}

function hasStrictToken(rawNormalized: string, wordNormalized: string, token: string): boolean {
  if (!token || !token.trim()) return false;
  const nfkcToken = token.normalize("NFKC");
  if (/^[A-Za-z0-9_]+$/.test(nfkcToken)) {
    const boundaryRe = new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(nfkcToken)}(?![A-Za-z0-9_])`);
    return boundaryRe.test(rawNormalized);
  }
  const wordToken = comparableWordText(token);
  if (!wordToken) return false;
  if (wordNormalized.includes(wordToken)) return true;
  const scriptBoundaryRe = buildScriptBoundaryRegex(wordToken);
  return scriptBoundaryRe ? scriptBoundaryRe.test(wordNormalized) : false;
}

export function countArabicLetters(value: string): number {
  return (value.match(/[\u0621-\u064a]/g) ?? []).length;
}

export async function validateDocxStructure(bytes: Buffer): Promise<DocxValidationResult> {
  const errors: string[] = [];
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch (err) {
    return {
      valid: false,
      errors: [`Invalid ZIP archive: ${err instanceof Error ? err.message : String(err)}`],
      hasContentTypes: false,
      hasRootRels: false,
      hasDocumentXml: false,
      hasStylesXml: false,
      hasVbaMacro: false,
      hasBidiMarkers: false,
      nativeTables: 0,
      totalTableRows: 0,
      dataRowsCount: 0,
      cantSplitRows: 0,
      dataRowsWithCantSplit: 0,
      imageCount: 0,
      decodedQr: [],
      plainText: "",
      documentXml: "",
    };
  }

  const hasContentTypes = Boolean(zip.file("[Content_Types].xml"));
  const hasRootRels = Boolean(zip.file("_rels/.rels"));
  const docFile = zip.file("word/document.xml");
  const hasDocumentXml = Boolean(docFile);
  const hasStylesXml = Boolean(zip.file("word/styles.xml"));
  const hasVbaMacro = Object.keys(zip.files).some(name => /vbaProject\.bin$/i.test(name));

  if (!hasContentTypes) errors.push("Missing [Content_Types].xml");
  if (!hasRootRels) errors.push("Missing _rels/.rels");
  if (!hasDocumentXml) errors.push("Missing word/document.xml");
  if (!hasStylesXml) errors.push("Missing word/styles.xml");
  if (hasVbaMacro) errors.push("Forbidden VBA macro binary (vbaProject.bin) detected");

  const documentXml = docFile ? await docFile.async("string") : "";
  if (hasDocumentXml && (!documentXml.includes("<w:document") || !documentXml.includes("</w:document>"))) {
    errors.push("Malformed word/document.xml root element");
  }

  const tables = documentXml.match(/<w:tbl\b[\s\S]*?<\/w:tbl>/g) ?? [];
  const allRows = documentXml.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) ?? [];
  const cantSplitRows = allRows.filter(row => /<w:cantSplit\b/.test(row)).length;

  // Distinguish evidence table rows (first table or tables with >1 row) from header rows
  let dataRowsCount = 0;
  let dataRowsWithCantSplit = 0;
  for (const tbl of tables) {
    const tblRows = tbl.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) ?? [];
    for (const row of tblRows) {
      if (/<w:tblHeader\b/.test(row)) continue;
      dataRowsCount += 1;
      if (/<w:cantSplit\b/.test(row)) dataRowsWithCantSplit += 1;
    }
  }

  const hasBidiMarkers =
    /<w:bidi\b/.test(documentXml) || /<w:rtl\b/.test(documentXml) || /<w:bidiVisual\b/.test(documentXml);

  const mediaFiles = Object.values(zip.files).filter(f => /^word\/media\/.*\.(png|jpg|jpeg)$/i.test(f.name));
  const mediaBuffers = await Promise.all(mediaFiles.map(f => f.async("nodebuffer")));
  const decodedQr = mediaBuffers.map(decodeQrPng).filter((v): v is string => Boolean(v));

  return {
    valid: errors.length === 0,
    errors,
    hasContentTypes,
    hasRootRels,
    hasDocumentXml,
    hasStylesXml,
    hasVbaMacro,
    hasBidiMarkers,
    nativeTables: tables.length,
    totalTableRows: allRows.length,
    dataRowsCount,
    cantSplitRows,
    dataRowsWithCantSplit,
    imageCount: mediaFiles.length,
    decodedQr,
    plainText: plainXml(documentXml),
    documentXml,
  };
}

export async function inspectPdfWithPoppler(pdfBytes: Buffer, scratchDir: string): Promise<PdfInspectionResult> {
  await mkdir(scratchDir, { recursive: true });
  const pdfPath = path.join(scratchDir, "inspect.pdf");
  await writeFile(pdfPath, pdfBytes);

  try {
    const infoOut = execFileSync(popplerBinary("pdfinfo"), [pdfPath], { encoding: "utf8", maxBuffer: 2 * 1024 * 1024 });
    const pagesMatch = /^Pages:\s+(\d+)/m.exec(infoOut);
    const pages = pagesMatch ? Number(pagesMatch[1]) : 0;

    const extractedText = execFileSync(popplerBinary("pdftotext"), ["-enc", "UTF-8", pdfPath, "-"], {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
    });
    const pageTexts = extractedText.split("\f").filter(p => p.trim().length > 0);

    const bboxXml = execFileSync(popplerBinary("pdftotext"), ["-bbox-layout", "-enc", "UTF-8", pdfPath, "-"], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });

    const pageMatches = Array.from(bboxXml.matchAll(/<page width="([\d.]+)" height="([\d.]+)">([\s\S]*?)<\/page>/g));
    const pageDimensions = pageMatches.map(m => ({ width: Number(m[1]), height: Number(m[2]) }));
    const allA4 =
      pageDimensions.length > 0 &&
      pageDimensions.every(d => Math.abs(d.width - 595.28) < 2.5 && Math.abs(d.height - 841.89) < 2.5);

    const outOfBoundsSamples: string[] = [];
    for (const [pageIdx, pageMatch] of Array.from(pageMatches.entries())) {
      const w = Number(pageMatch[1]);
      const h = Number(pageMatch[2]);
      for (const word of Array.from(pageMatch[3]!.matchAll(/<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">([\s\S]*?)<\/word>/g))) {
        const left = Number(word[1]);
        const top = Number(word[2]);
        const right = Number(word[3]);
        const bottom = Number(word[4]);
        if (!(left >= 8 && top >= 8 && right <= w - 8 && bottom <= h - 8 && right >= left && bottom >= top)) {
          outOfBoundsSamples.push(`p${pageIdx + 1}:${plainXml(word[5]!)}`);
        }
      }
    }

    const imageListOutput = execFileSync(popplerBinary("pdfimages"), ["-list", pdfPath], { encoding: "utf8" });
    const imageCount = (imageListOutput.match(/^\s*\d+\s+\d+\s+image\s/gm) ?? []).length;

    const prefix = path.join(scratchDir, "rendered-page");
    execFileSync(popplerBinary("pdftoppm"), ["-png", "-r", "120", pdfPath, prefix], {
      timeout: 120_000,
      maxBuffer: 2 * 1024 * 1024,
    });
    const renderedPagePngs = (await readdir(scratchDir))
      .filter(f => f.startsWith("rendered-page-") && f.endsWith(".png"))
      .sort()
      .map(f => path.join(scratchDir, f));

    const decodedQrByPage: Array<{ page: number; url: string }> = [];
    for (const [idx, pngPath] of Array.from(renderedPagePngs.entries())) {
      const buf = await readFile(pngPath);
      const url = decodeQrPng(buf);
      if (url) decodedQrByPage.push({ page: idx + 1, url });
    }

    return {
      pages,
      pageDimensions,
      allA4,
      allWithinPrintableBounds: outOfBoundsSamples.length === 0,
      outOfBoundsSamples: outOfBoundsSamples.slice(0, 10),
      extractedText,
      pageTexts,
      arabicLetters: countArabicLetters(extractedText),
      imageListOutput,
      imageCount,
      renderedPagePngs,
      decodedQrByPage,
    };
  } finally {
    await rm(scratchDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export function checkStressMarkers(text: string, markers: readonly string[]) {
  const rawNormalized = text.normalize("NFKC");
  const wordNormalized = comparableWordText(text);
  const missing = markers.filter(marker => !hasStrictToken(rawNormalized, wordNormalized, marker));
  return {
    total: markers.length,
    retained: markers.length - missing.length,
    missing,
  };
}

export function checkPdfDocxParity(pdfText: string, docxText: string, expectedTokens: readonly string[]) {
  const rawPdf = pdfText.normalize("NFKC");
  const rawDocx = docxText.normalize("NFKC");
  const wordPdf = comparableWordText(pdfText);
  const wordDocx = comparableWordText(docxText);
  const missingInPdf: string[] = [];
  const missingInDocx: string[] = [];

  for (const token of expectedTokens) {
    if (!token || !token.trim()) {
      missingInPdf.push(token);
      missingInDocx.push(token);
      continue;
    }
    if (!hasStrictToken(rawPdf, wordPdf, token)) missingInPdf.push(token);
    if (!hasStrictToken(rawDocx, wordDocx, token)) missingInDocx.push(token);
  }

  return {
    matched: missingInPdf.length === 0 && missingInDocx.length === 0,
    missingInPdf,
    missingInDocx,
  };
}
