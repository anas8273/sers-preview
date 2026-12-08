import jsQR from "jsqr";
import { PNG } from "pngjs";
import JSZip from "jszip";

const MAX_ZIP_ENTRIES = 2_000;
const MAX_XML_PART_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_XML_BYTES = 64 * 1024 * 1024;
const MAX_XML_DEPTH = 256;

const WML_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const WML_STRICT_NS = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const OPC_RELS_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const CONTENT_TYPES_NS = "http://schemas.openxmlformats.org/package/2006/content-types";
const XML_NS = "http://www.w3.org/XML/1998/namespace";
const XMLNS_NS = "http://www.w3.org/2000/xmlns/";

export function decodeQrPng(bytes: Buffer) {
  const png = PNG.sync.read(bytes);
  return jsQR(new Uint8ClampedArray(png.data), png.width, png.height, { inversionAttempts: "dontInvert" })?.data ?? null;
}

export function comparableText(value: string) {
  return value.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, "").normalize("NFC");
}

function isValidXmlCharCodePoint(cp: number): boolean {
  return (
    cp === 0x09 ||
    cp === 0x0a ||
    cp === 0x0d ||
    (cp >= 0x20 && cp <= 0xd7ff) ||
    (cp >= 0xe000 && cp <= 0xfffd) ||
    (cp >= 0x10000 && cp <= 0x10ffff)
  );
}

function isXmlWhitespaceCode(cp: number): boolean {
  return cp === 0x20 || cp === 0x09 || cp === 0x0a || cp === 0x0d;
}

function isAsciiDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

function isAsciiHexDigit(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x46) ||
    (code >= 0x61 && code <= 0x66)
  );
}

function isAsciiLetter(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

function isXmlNameStartChar(cp: number): boolean {
  return (
    cp === 0x3a ||
    cp === 0x5f ||
    (cp >= 0x41 && cp <= 0x5a) ||
    (cp >= 0x61 && cp <= 0x7a) ||
    (cp >= 0xc0 && cp <= 0xd6) ||
    (cp >= 0xd8 && cp <= 0xf6) ||
    (cp >= 0xf8 && cp <= 0x2ff) ||
    (cp >= 0x370 && cp <= 0x37d) ||
    (cp >= 0x37f && cp <= 0x1fff) ||
    (cp >= 0x200c && cp <= 0x200d) ||
    (cp >= 0x2070 && cp <= 0x218f) ||
    (cp >= 0x2c00 && cp <= 0x2fef) ||
    (cp >= 0x3001 && cp <= 0xd7ff) ||
    (cp >= 0xf900 && cp <= 0xfdcf) ||
    (cp >= 0xfdf0 && cp <= 0xfffd) ||
    (cp >= 0x10000 && cp <= 0xeffff)
  );
}

function isXmlNameChar(cp: number): boolean {
  return (
    isXmlNameStartChar(cp) ||
    cp === 0x2d ||
    cp === 0x2e ||
    (cp >= 0x30 && cp <= 0x39) ||
    cp === 0xb7 ||
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x203f && cp <= 0x2040)
  );
}

export function decodeXmlEntities(raw: string, options: { strict: boolean } = { strict: true }): string {
  if (!raw.includes("&")) return raw;
  let out = "";
  let i = 0;
  while (i < raw.length) {
    const ampIdx = raw.indexOf("&", i);
    if (ampIdx === -1) {
      out += raw.slice(i);
      break;
    }
    out += raw.slice(i, ampIdx);

    const maxScan = Math.min(raw.length, ampIdx + 24);
    let semiIdx = -1;
    let invalidBeforeSemi = false;
    for (let j = ampIdx + 1; j < maxScan; j += 1) {
      const ch = raw.charCodeAt(j);
      if (ch === 0x3b) {
        semiIdx = j;
        break;
      }
      if (ch === 0x26 || ch === 0x3c || isXmlWhitespaceCode(ch)) {
        invalidBeforeSemi = true;
        break;
      }
    }

    if (semiIdx === -1 || invalidBeforeSemi) {
      if (options.strict) {
        throw new Error(`Invalid or unclosed XML entity reference at offset ${ampIdx}`);
      }
      out += "&";
      i = ampIdx + 1;
      continue;
    }

    const ref = raw.slice(ampIdx + 1, semiIdx);
    let decoded: string | null = null;
    if (ref === "amp") decoded = "&";
    else if (ref === "lt") decoded = "<";
    else if (ref === "gt") decoded = ">";
    else if (ref === "quot") decoded = '"';
    else if (ref === "apos") decoded = "'";
    else if (ref.startsWith("#")) {
      let cp = -1;
      if (ref.length >= 3 && (ref[1] === "x" || ref[1] === "X")) {
        const hex = ref.slice(2);
        let allHex = hex.length > 0;
        for (let k = 0; k < hex.length; k += 1) {
          if (!isAsciiHexDigit(hex.charCodeAt(k))) {
            allHex = false;
            break;
          }
        }
        if (allHex) {
          cp = Number.parseInt(hex, 16);
        }
      } else if (ref.length >= 2) {
        const dec = ref.slice(1);
        let allDec = dec.length > 0;
        for (let k = 0; k < dec.length; k += 1) {
          if (!isAsciiDigit(dec.charCodeAt(k))) {
            allDec = false;
            break;
          }
        }
        if (allDec) {
          cp = Number.parseInt(dec, 10);
        }
      }
      if (Number.isSafeInteger(cp) && isValidXmlCharCodePoint(cp)) {
        decoded = String.fromCodePoint(cp);
      }
    }

    if (decoded === null) {
      if (options.strict) {
        throw new Error(`Invalid XML entity reference "&${ref};"`);
      }
      out += raw.slice(ampIdx, semiIdx + 1);
      i = semiIdx + 1;
      continue;
    }

    out += decoded;
    i = semiIdx + 1;
  }
  return out;
}

export type XmlAttribute = {
  rawName: string;
  prefix: string;
  localName: string;
  namespaceUri: string;
  value: string;
};

export type XmlElement = {
  rawName: string;
  prefix: string;
  localName: string;
  namespaceUri: string;
  attributes: XmlAttribute[];
  children: XmlElement[];
  content: Array<string | XmlElement>;
};

function splitQName(rawName: string): { prefix: string; localName: string } {
  if (!rawName) throw new Error("Empty XML QName");
  const colonIdx = rawName.indexOf(":");
  if (colonIdx === -1) {
    return { prefix: "", localName: rawName };
  }
  if (colonIdx === 0 || colonIdx === rawName.length - 1 || rawName.indexOf(":", colonIdx + 1) !== -1) {
    throw new Error(`Invalid XML QName "${rawName}"`);
  }
  return {
    prefix: rawName.slice(0, colonIdx),
    localName: rawName.slice(colonIdx + 1),
  };
}

export function parseXmlDocument(xml: string): XmlElement {
  const src = xml.charCodeAt(0) === 0xfeff ? xml.slice(1) : xml;

  for (let idx = 0; idx < src.length; ) {
    const cp = src.codePointAt(idx)!;
    if (!isValidXmlCharCodePoint(cp)) {
      throw new Error(`Disallowed XML character code point U+${cp.toString(16).toUpperCase()} at offset ${idx}`);
    }
    idx += cp > 0xffff ? 2 : 1;
  }

  let pos = 0;
  const stack: Array<{ el: XmlElement; nsMap: Map<string, string> }> = [];
  let root: XmlElement | null = null;
  const rootNsMap = new Map<string, string>([["xml", XML_NS]]);

  const skipWs = () => {
    while (pos < src.length && isXmlWhitespaceCode(src.charCodeAt(pos))) {
      pos += 1;
    }
  };

  const readName = (): string => {
    if (pos >= src.length) {
      throw new Error(`Unexpected end of XML while reading name at offset ${pos}`);
    }
    const start = pos;
    const firstCp = src.codePointAt(pos)!;
    if (!isXmlNameStartChar(firstCp)) {
      throw new Error(`Invalid XML name start character at offset ${pos}`);
    }
    pos += firstCp > 0xffff ? 2 : 1;
    while (pos < src.length) {
      const cp = src.codePointAt(pos)!;
      if (!isXmlNameChar(cp)) break;
      pos += cp > 0xffff ? 2 : 1;
    }
    return src.slice(start, pos);
  };

  while (pos < src.length) {
    if (src[pos] === "<") {
      if (src.startsWith("<?", pos)) {
        const piStart = pos;
        pos += 2;
        const target = readName();
        if (target.toLowerCase() === "xml" && (piStart !== 0 || stack.length > 0 || root !== null)) {
          throw new Error(`Misplaced XML declaration at offset ${piStart}`);
        }
        if (pos < src.length && !src.startsWith("?>", pos) && !isXmlWhitespaceCode(src.charCodeAt(pos))) {
          throw new Error(`Malformed processing instruction at offset ${piStart}`);
        }
        const end = src.indexOf("?>", pos);
        if (end === -1) {
          throw new Error(`Unclosed processing instruction starting at offset ${piStart}`);
        }
        pos = end + 2;
        continue;
      }

      if (src.startsWith("<!--", pos)) {
        const cmtStart = pos;
        const end = src.indexOf("-->", pos + 4);
        if (end === -1) {
          throw new Error(`Unclosed XML comment starting at offset ${cmtStart}`);
        }
        const body = src.slice(pos + 4, end);
        if (body.includes("--") || body.endsWith("-")) {
          throw new Error(`Invalid '--' sequence inside XML comment at offset ${cmtStart}`);
        }
        pos = end + 3;
        continue;
      }

      if (src.startsWith("<![CDATA[", pos)) {
        if (stack.length === 0) {
          throw new Error(`CDATA section outside root element at offset ${pos}`);
        }
        const end = src.indexOf("]]>", pos + 9);
        if (end === -1) {
          throw new Error(`Unclosed CDATA section starting at offset ${pos}`);
        }
        const cdataText = src.slice(pos + 9, end);
        if (cdataText) {
          stack[stack.length - 1]!.el.content.push(cdataText);
        }
        pos = end + 3;
        continue;
      }

      if (src.startsWith("<!", pos)) {
        throw new Error(`Disallowed DTD/DOCTYPE/ENTITY declaration at offset ${pos}`);
      }

      if (src.startsWith("</", pos)) {
        if (stack.length === 0) {
          throw new Error(`Unexpected closing tag outside root element at offset ${pos}`);
        }
        pos += 2;
        const rawName = readName();
        skipWs();
        if (src[pos] !== ">") {
          throw new Error(`Malformed closing tag </${rawName}> at offset ${pos}`);
        }
        pos += 1;
        const popped = stack.pop()!;
        if (popped.el.rawName !== rawName) {
          throw new Error(`Mismatched closing tag: expected </${popped.el.rawName}>, got </${rawName}>`);
        }
        continue;
      }

      // Opening or self-closing tag
      if (stack.length >= MAX_XML_DEPTH) {
        throw new Error(`XML nesting depth exceeds maximum (${MAX_XML_DEPTH}) at offset ${pos}`);
      }
      pos += 1;
      const rawName = readName();
      const { prefix, localName } = splitQName(rawName);
      const rawAttrs: Array<{ rawName: string; value: string }> = [];
      const seenRawAttrs = new Set<string>();
      let selfClosing = false;

      while (true) {
        const wsBefore = pos;
        skipWs();
        const hadWs = pos > wsBefore;
        if (pos >= src.length) {
          throw new Error(`Unclosed start tag <${rawName}>`);
        }
        if (src.startsWith("/>", pos)) {
          selfClosing = true;
          pos += 2;
          break;
        }
        if (src[pos] === ">") {
          selfClosing = false;
          pos += 1;
          break;
        }
        if (!hadWs) {
          throw new Error(`Missing whitespace before attribute in <${rawName}> at offset ${pos}`);
        }
        const attrName = readName();
        splitQName(attrName);
        if (seenRawAttrs.has(attrName)) {
          throw new Error(`Duplicate attribute "${attrName}" on <${rawName}>`);
        }
        seenRawAttrs.add(attrName);
        skipWs();
        if (src[pos] !== "=") {
          throw new Error(`Expected '=' after attribute "${attrName}" on <${rawName}>`);
        }
        pos += 1;
        skipWs();
        const quote = src[pos];
        if (quote !== '"' && quote !== "'") {
          throw new Error(`Expected quoted value for attribute "${attrName}" on <${rawName}>`);
        }
        pos += 1;
        const valStart = pos;
        while (pos < src.length && src[pos] !== quote) {
          if (src[pos] === "<") {
            throw new Error(`Unescaped '<' inside attribute "${attrName}" on <${rawName}>`);
          }
          pos += 1;
        }
        if (pos >= src.length) {
          throw new Error(`Unclosed attribute value for "${attrName}" on <${rawName}>`);
        }
        const rawVal = src.slice(valStart, pos);
        pos += 1;
        const decodedVal = decodeXmlEntities(rawVal, { strict: true });
        rawAttrs.push({ rawName: attrName, value: decodedVal });
      }

      const parentNsMap = stack.length > 0 ? stack[stack.length - 1]!.nsMap : rootNsMap;
      const nsMap = new Map(parentNsMap);

      for (const attr of rawAttrs) {
        if (attr.rawName === "xmlns") {
          if (attr.value === XML_NS || attr.value === XMLNS_NS) {
            throw new Error(`Reserved namespace URI "${attr.value}" for default xmlns`);
          }
          nsMap.set("", attr.value);
        } else if (attr.rawName.startsWith("xmlns:")) {
          const declPrefix = attr.rawName.slice(6);
          if (!declPrefix || declPrefix.includes(":")) {
            throw new Error(`Invalid namespace declaration "${attr.rawName}"`);
          }
          if (declPrefix === "xmlns") {
            throw new Error(`Reserved namespace prefix "xmlns"`);
          }
          if (attr.value === "") {
            throw new Error(`Empty namespace URI for xmlns:${declPrefix}`);
          }
          if (attr.value === XMLNS_NS) {
            throw new Error(`Reserved namespace URI "${XMLNS_NS}"`);
          }
          if (declPrefix === "xml" && attr.value !== XML_NS) {
            throw new Error(`Invalid rebinding of reserved prefix "xml"`);
          }
          if (declPrefix !== "xml" && attr.value === XML_NS) {
            throw new Error(`Reserved namespace URI "${XML_NS}" cannot be bound to "${declPrefix}"`);
          }
          nsMap.set(declPrefix, attr.value);
        }
      }

      let namespaceUri = "";
      if (prefix) {
        const bound = nsMap.get(prefix);
        if (!bound) {
          throw new Error(`Unbound namespace prefix "${prefix}" on <${rawName}>`);
        }
        namespaceUri = bound;
      } else {
        namespaceUri = nsMap.get("") ?? "";
      }

      const attributes: XmlAttribute[] = [];
      const seenExpandedAttrs = new Set<string>();
      for (const attr of rawAttrs) {
        if (attr.rawName === "xmlns" || attr.rawName.startsWith("xmlns:")) {
          continue;
        }
        const { prefix: aPrefix, localName: aLocal } = splitQName(attr.rawName);
        let aNs = "";
        if (aPrefix) {
          const bound = nsMap.get(aPrefix);
          if (!bound) {
            throw new Error(`Unbound namespace prefix "${aPrefix}" on attribute "${attr.rawName}"`);
          }
          aNs = bound;
        }
        const expandedKey = `${aNs}\u0000${aLocal}`;
        if (seenExpandedAttrs.has(expandedKey)) {
          throw new Error(`Duplicate expanded attribute "${attr.rawName}" on <${rawName}>`);
        }
        seenExpandedAttrs.add(expandedKey);
        attributes.push({
          rawName: attr.rawName,
          prefix: aPrefix,
          localName: aLocal,
          namespaceUri: aNs,
          value: attr.value,
        });
      }

      const el: XmlElement = {
        rawName,
        prefix,
        localName,
        namespaceUri,
        attributes,
        children: [],
        content: [],
      };

      if (stack.length === 0) {
        if (root !== null) {
          throw new Error(`Multiple root elements in XML document (<${el.rawName}>)`);
        }
        root = el;
      } else {
        const parent = stack[stack.length - 1]!.el;
        parent.children.push(el);
        parent.content.push(el);
      }

      if (!selfClosing) {
        stack.push({ el, nsMap });
      }
      continue;
    }

    // Character data outside tags
    const nextLt = src.indexOf("<", pos);
    const chunk = nextLt === -1 ? src.slice(pos) : src.slice(pos, nextLt);
    pos = nextLt === -1 ? src.length : nextLt;
    if (stack.length === 0) {
      for (let i = 0; i < chunk.length; i += 1) {
        if (!isXmlWhitespaceCode(chunk.charCodeAt(i))) {
          throw new Error(`Unexpected character data outside root element at offset ${pos - chunk.length + i}`);
        }
      }
    } else {
      if (chunk.includes("]]>")) {
        throw new Error(`Literal ']]>' is disallowed in XML character data`);
      }
      const decoded = decodeXmlEntities(chunk, { strict: true });
      if (decoded) {
        stack[stack.length - 1]!.el.content.push(decoded);
      }
    }
  }

  if (stack.length > 0) {
    throw new Error(`Unclosed XML element <${stack[stack.length - 1]!.el.rawName}>`);
  }
  if (root === null) {
    throw new Error("Empty XML document");
  }
  return root;
}

function extractElementText(el: XmlElement): string {
  const parts: string[] = [];
  const stack: Array<string | XmlElement> = [];
  for (let i = el.content.length - 1; i >= 0; i -= 1) {
    stack.push(el.content[i]!);
  }
  while (stack.length > 0) {
    const item = stack.pop()!;
    if (typeof item === "string") {
      parts.push(item);
    } else {
      for (let i = item.content.length - 1; i >= 0; i -= 1) {
        stack.push(item.content[i]!);
      }
    }
  }
  return parts.join("");
}

export function plainXml(value: string): string {
  let out = "";
  let pos = 0;
  while (pos < value.length) {
    if (value.startsWith("<?", pos)) {
      const end = value.indexOf("?>", pos + 2);
      if (end !== -1) {
        pos = end + 2;
        continue;
      }
    }
    if (value.startsWith("<!--", pos)) {
      const end = value.indexOf("-->", pos + 4);
      if (end !== -1) {
        pos = end + 3;
        continue;
      }
    }
    if (value.startsWith("<![CDATA[", pos)) {
      const end = value.indexOf("]]>", pos + 9);
      if (end !== -1) {
        out += value.slice(pos + 9, end);
        pos = end + 3;
        continue;
      }
    }
    if (value[pos] === "<") {
      let p = pos + 1;
      let quote: string | null = null;
      while (p < value.length) {
        const ch = value[p]!;
        if (quote) {
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === ">") {
          break;
        }
        p += 1;
      }
      if (p < value.length && value[p] === ">") {
        pos = p + 1;
        continue;
      }
      out += decodeXmlEntities(value.slice(pos), { strict: false });
      break;
    }
    const nextLt = value.indexOf("<", pos);
    const seg = nextLt === -1 ? value.slice(pos) : value.slice(pos, nextLt);
    out += decodeXmlEntities(seg, { strict: false });
    pos = nextLt === -1 ? value.length : nextLt;
  }
  return out;
}

function isWmlNamespace(ns: string): boolean {
  return ns === WML_NS || ns === WML_STRICT_NS;
}

function walkElements(root: XmlElement, visitor: (el: XmlElement, depth: number) => void, initialDepth = 0): void {
  const stack: Array<{ el: XmlElement; depth: number }> = [{ el: root, depth: initialDepth }];
  while (stack.length > 0) {
    const { el, depth } = stack.pop()!;
    visitor(el, depth);
    for (let i = el.children.length - 1; i >= 0; i -= 1) {
      stack.push({ el: el.children[i]!, depth: depth + 1 });
    }
  }
}

function isOoxmlToggleOn(el: XmlElement): boolean {
  const valAttr = el.attributes.find(
    a => a.localName === "val" && (isWmlNamespace(a.namespaceUri) || a.namespaceUri === ""),
  );
  if (!valAttr) return true;
  const v = valAttr.value.trim().toLowerCase();
  return v === "1" || v === "true" || v === "on";
}

function collectDirectTableRows(tbl: XmlElement): XmlElement[] {
  const rows: XmlElement[] = [];
  const stack: XmlElement[] = [];
  for (let i = tbl.children.length - 1; i >= 0; i -= 1) {
    stack.push(tbl.children[i]!);
  }
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.localName === "tbl" && isWmlNamespace(node.namespaceUri)) {
      continue;
    }
    if (node.localName === "tr" && isWmlNamespace(node.namespaceUri)) {
      rows.push(node);
      continue;
    }
    for (let i = node.children.length - 1; i >= 0; i -= 1) {
      stack.push(node.children[i]!);
    }
  }
  return rows;
}

function rowHasCantSplit(row: XmlElement): boolean {
  for (const child of row.children) {
    if (child.localName === "trPr" && isWmlNamespace(child.namespaceUri)) {
      for (const prop of child.children) {
        if (prop.localName === "cantSplit" && isWmlNamespace(prop.namespaceUri) && isOoxmlToggleOn(prop)) {
          return true;
        }
      }
    }
  }
  return false;
}

function paragraphHasBidi(p: XmlElement): boolean {
  for (const child of p.children) {
    if (child.localName === "pPr" && isWmlNamespace(child.namespaceUri)) {
      for (const prop of child.children) {
        if (prop.localName === "bidi" && isWmlNamespace(prop.namespaceUri) && isOoxmlToggleOn(prop)) {
          return true;
        }
      }
    }
  }
  return false;
}

function isRelsPath(entryName: string): boolean {
  const lower = entryName.toLowerCase();
  if (!lower.endsWith(".rels")) return false;
  const parts = lower.split("/");
  if (parts.length === 2) {
    return parts[0] === "_rels";
  }
  return parts.length >= 3 && parts[parts.length - 2] === "_rels";
}

function isWordMediaPng(entryName: string): boolean {
  const lower = entryName.toLowerCase();
  return lower.startsWith("word/media/") && lower.endsWith(".png");
}

function isEmbeddedOdttf(entryName: string): boolean {
  const lower = entryName.toLowerCase();
  return lower.startsWith("word/fonts/") && lower.endsWith(".odttf");
}

function isVbaProjectBin(entryName: string): boolean {
  return entryName.toLowerCase().endsWith("vbaproject.bin");
}

function hasControlOrNul(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function hasUriScheme(value: string): boolean {
  let i = 0;
  while (i < value.length && value.charCodeAt(i) <= 0x20) {
    i += 1;
  }
  if (i >= value.length || !isAsciiLetter(value.charCodeAt(i))) {
    return false;
  }
  i += 1;
  while (i < value.length) {
    const code = value.charCodeAt(i);
    if (code === 0x3a) return true; // ':'
    if (code === 0x2f || code === 0x3f || code === 0x23) return false; // '/', '?', '#'
    if (
      isAsciiLetter(code) ||
      isAsciiDigit(code) ||
      code === 0x2b || // '+'
      code === 0x2d || // '-'
      code === 0x2e // '.'
    ) {
      i += 1;
      continue;
    }
    return false;
  }
  return false;
}

function resolveOpcTarget(sourceDir: string, relTarget: string): string | null {
  const isAbsolute = relTarget.startsWith("/");
  const baseSegments = isAbsolute || !sourceDir ? [] : sourceDir.split("/").filter(Boolean);
  const relSegments = (isAbsolute ? relTarget.slice(1) : relTarget).split("/");
  const segments = [...baseSegments];
  for (const seg of relSegments) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (segments.length === 0) return null;
      segments.pop();
      continue;
    }
    segments.push(seg);
  }
  if (segments.length === 0) return null;
  return segments.join("/");
}

function getRelAttr(
  el: XmlElement,
  canonicalName: string,
): { value: string | undefined; values: string[]; nonCanonicalCase: boolean; hasCollision: boolean } {
  const lowerTarget = canonicalName.toLowerCase();
  const unprefixed = el.attributes.filter(
    a => a.prefix === "" && a.namespaceUri === "" && a.localName.toLowerCase() === lowerTarget,
  );
  if (unprefixed.length === 0) {
    return { value: undefined, values: [], nonCanonicalCase: false, hasCollision: false };
  }
  const exact = unprefixed.find(a => a.localName === canonicalName);
  const primary = exact ?? unprefixed[0]!;
  return {
    value: primary.value,
    values: unprefixed.map(a => a.value),
    nonCanonicalCase: unprefixed.some(a => a.localName !== canonicalName),
    hasCollision: unprefixed.length > 1,
  };
}

export async function inspectNativeDocx(bytes: Buffer) {
  const zip = await JSZip.loadAsync(bytes);
  const docEntry = zip.files["word/document.xml"];
  if (!docEntry || docEntry.dir) {
    throw new Error("Missing word/document.xml in DOCX archive");
  }
  const xml = await docEntry.async("string");
  const docRoot = parseXmlDocument(xml);
  let nativeTables = 0;
  walkElements(docRoot, el => {
    if (el.localName === "tbl" && isWmlNamespace(el.namespaceUri)) {
      nativeTables += 1;
    }
  });
  const media = await Promise.all(
    Object.values(zip.files)
      .filter(file => !file.dir && isWordMediaPng(file.name))
      .map(file => file.async("nodebuffer")),
  );
  return {
    text: extractElementText(docRoot),
    nativeTables,
    decodedQr: media.map(decodeQrPng).filter(Boolean),
    imageCount: media.length,
  };
}

export type DocxStructureValidation = {
  valid: boolean;
  missingParts: string[];
  brokenRels: string[];
  externalRels: string[];
  malformedParts: string[];
  nativeTables: number;
  tableRowCount: number;
  bidiVisualCount: number;
  tblHeaderCount: number;
  cantSplitRows: number;
  rowsWithoutCantSplit: number;
  paragraphCount: number;
  inlineBidiParagraphs: number;
  stylesHasBidiDefaults: boolean;
  embeddedFontFiles: string[];
  hasEmbedTrueTypeFonts: boolean;
  hasVbaMacro: boolean;
  errors: string[];
};

const REQUIRED_DOCX_PARTS = [
  "[Content_Types].xml",
  "_rels/.rels",
  "word/document.xml",
  "word/_rels/document.xml.rels",
] as const;

export async function validateDocxStructure(
  bytes: Buffer,
  options?: {
    expectEmbeddedFonts?: boolean;
    expectTableHeader?: boolean;
    expectCantSplit?: boolean;
  },
): Promise<DocxStructureValidation> {
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  const allEntryNames = Object.keys(zip.files);
  const missingParts = REQUIRED_DOCX_PARTS.filter(part => {
    const entry = zip.files[part];
    return !entry || entry.dir;
  });
  const brokenRels: string[] = [];
  const externalRels: string[] = [];
  const malformedParts: string[] = [];
  const errors: string[] = [];

  if (allEntryNames.length > MAX_ZIP_ENTRIES) {
    malformedParts.push("ZIP archive");
    errors.push(`ZIP entry count (${allEntryNames.length}) exceeds maximum (${MAX_ZIP_ENTRIES})`);
    return {
      valid: false,
      missingParts: [...missingParts],
      brokenRels,
      externalRels,
      malformedParts,
      nativeTables: 0,
      tableRowCount: 0,
      bidiVisualCount: 0,
      tblHeaderCount: 0,
      cantSplitRows: 0,
      rowsWithoutCantSplit: 0,
      paragraphCount: 0,
      inlineBidiParagraphs: 0,
      stylesHasBidiDefaults: false,
      embeddedFontFiles: [],
      hasEmbedTrueTypeFonts: false,
      hasVbaMacro: allEntryNames.some(isVbaProjectBin),
      errors,
    };
  }

  const readState = { totalXmlBytes: 0 };
  const readBoundedXml = async (partPath: string): Promise<string | null> => {
    const entry = zip.files[partPath];
    if (!entry || entry.dir) return null;
    const declaredSize = (entry as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize;
    if (
      typeof declaredSize === "number" &&
      Number.isFinite(declaredSize) &&
      declaredSize >= 0 &&
      (declaredSize > MAX_XML_PART_BYTES || readState.totalXmlBytes + declaredSize > MAX_TOTAL_XML_BYTES)
    ) {
      malformedParts.push(partPath);
      errors.push(`XML part "${partPath}" declared uncompressed size (${declaredSize} bytes) exceeds bounds`);
      return null;
    }
    const buf = await entry.async("nodebuffer");
    if (buf.byteLength > MAX_XML_PART_BYTES || readState.totalXmlBytes + buf.byteLength > MAX_TOTAL_XML_BYTES) {
      malformedParts.push(partPath);
      errors.push(`XML part "${partPath}" decompressed size (${buf.byteLength} bytes) exceeds bounds`);
      return null;
    }
    readState.totalXmlBytes += buf.byteLength;
    return buf.toString("utf8");
  };

  let hasMacroContentType = false;
  if (zip.files["[Content_Types].xml"] && !zip.files["[Content_Types].xml"]!.dir) {
    const ctXml = await readBoundedXml("[Content_Types].xml");
    if (ctXml !== null) {
      try {
        const ctRoot = parseXmlDocument(ctXml);
        if (ctRoot.localName !== "Types" || ctRoot.namespaceUri !== CONTENT_TYPES_NS) {
          malformedParts.push("[Content_Types].xml");
          errors.push(`Invalid [Content_Types].xml root element <${ctRoot.rawName}>`);
        } else {
          for (const child of ctRoot.children) {
            if (child.localName === "Default" || child.localName === "Override") {
              const ct = child.attributes.find(a => a.localName === "ContentType")?.value ?? "";
              const lowerCt = ct.toLowerCase();
              if (lowerCt.includes("macroenabled") || lowerCt.includes("vbaproject")) {
                hasMacroContentType = true;
              }
            }
          }
        }
      } catch (err) {
        malformedParts.push("[Content_Types].xml");
        errors.push(`Malformed XML in [Content_Types].xml: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  const relsFiles = allEntryNames.filter(name => !zip.files[name]?.dir && isRelsPath(name));
  for (const relsPath of relsFiles) {
    const relsXml = await readBoundedXml(relsPath);
    if (relsXml === null) {
      brokenRels.push(`${relsPath}:size-limit-exceeded`);
      continue;
    }

    try {
      const relsRoot = parseXmlDocument(relsXml);

      if (
        relsRoot.localName.toLowerCase() !== "relationships" ||
        (relsRoot.namespaceUri !== "" && relsRoot.namespaceUri !== OPC_RELS_NS)
      ) {
        malformedParts.push(relsPath);
        brokenRels.push(`${relsPath}:invalid-root`);
        errors.push(`Invalid OPC relationships root in ${relsPath}: <${relsRoot.rawName}>`);
        continue;
      }
      if (relsRoot.localName !== "Relationships" || relsRoot.namespaceUri !== OPC_RELS_NS) {
        errors.push(`Non-canonical OPC relationships root in ${relsPath}: <${relsRoot.rawName}>`);
      }

      const lastSlash = relsPath.lastIndexOf("/");
      const relsDir = lastSlash === -1 ? "" : relsPath.slice(0, lastSlash);
      const sourceDir = relsDir === "_rels" ? "" : relsDir.slice(0, relsDir.length - "/_rels".length);
      const seenIds = new Set<string>();

      walkElements(relsRoot, (el, depth) => {
        if (el.localName.toLowerCase() !== "relationship") return;
        if (
          depth !== 1 ||
          el.localName !== "Relationship" ||
          (el.namespaceUri !== "" && el.namespaceUri !== OPC_RELS_NS)
        ) {
          errors.push(`Non-canonical <${el.rawName}> placement or casing in ${relsPath}`);
        }

        for (const attr of el.attributes) {
          const lowerLocal = attr.localName.toLowerCase();
          if (
            (attr.prefix !== "" || attr.namespaceUri !== "") &&
            (lowerLocal === "id" || lowerLocal === "type" || lowerLocal === "target" || lowerLocal === "targetmode")
          ) {
            brokenRels.push(`${relsPath}:prefixed-attr:${attr.rawName}`);
            errors.push(`Forbidden prefixed relationship attribute "${attr.rawName}" in ${relsPath}`);
          }
        }

        const idAttr = getRelAttr(el, "Id");
        const typeAttr = getRelAttr(el, "Type");
        const targetAttr = getRelAttr(el, "Target");
        const modeAttr = getRelAttr(el, "TargetMode");

        for (const [canonicalName, parsedAttr] of [
          ["Id", idAttr],
          ["Type", typeAttr],
          ["Target", targetAttr],
          ["TargetMode", modeAttr],
        ] as const) {
          if (parsedAttr.hasCollision) {
            brokenRels.push(`${relsPath}:colliding-attr:${canonicalName}`);
            errors.push(`Colliding case-variant "${canonicalName}" attributes in ${relsPath}`);
          }
          if (parsedAttr.nonCanonicalCase) {
            brokenRels.push(`${relsPath}:non-canonical-attr:${canonicalName}`);
            errors.push(`Non-canonical "${canonicalName}" attribute casing in ${relsPath}`);
          }
        }

        if (idAttr.value !== undefined && idAttr.value !== "") {
          if (seenIds.has(idAttr.value)) {
            brokenRels.push(`${relsPath}:duplicate-id:${idAttr.value}`);
            errors.push(`Duplicate relationship Id "${idAttr.value}" in ${relsPath}`);
          }
          seenIds.add(idAttr.value);
        }

        const target = targetAttr.value;
        const hasExternalMode = modeAttr.values.some(v => v.trim().toLowerCase() === "external");
        if (hasExternalMode) {
          externalRels.push(`${relsPath}:${target ?? ""}`);
          return;
        }
        const invalidMode = modeAttr.values.find(v => v.trim().toLowerCase() !== "internal");
        if (invalidMode !== undefined) {
          brokenRels.push(`${relsPath}:${target ?? ""}`);
          errors.push(`Invalid TargetMode "${invalidMode}" in ${relsPath}`);
          return;
        }

        if (targetAttr.values.length === 0) {
          brokenRels.push(`${relsPath}:`);
          return;
        }

        for (const candidateTarget of targetAttr.values) {
          if (!candidateTarget.trim()) {
            brokenRels.push(`${relsPath}:${candidateTarget}`);
            continue;
          }
          if (
            hasControlOrNul(candidateTarget) ||
            candidateTarget.includes("\\") ||
            candidateTarget.startsWith("//") ||
            hasUriScheme(candidateTarget)
          ) {
            brokenRels.push(`${relsPath}:${candidateTarget}`);
            continue;
          }

          const hashIdx = candidateTarget.indexOf("#");
          const withoutFragment = hashIdx === -1 ? candidateTarget : candidateTarget.slice(0, hashIdx);
          if (withoutFragment.includes("?")) {
            brokenRels.push(`${relsPath}:${candidateTarget}`);
            continue;
          }

          let decodedTarget: string;
          try {
            decodedTarget = decodeURIComponent(withoutFragment);
          } catch {
            brokenRels.push(`${relsPath}:${candidateTarget}`);
            continue;
          }
          if (
            hasControlOrNul(decodedTarget) ||
            decodedTarget.includes("\\") ||
            decodedTarget.startsWith("//") ||
            hasUriScheme(decodedTarget)
          ) {
            brokenRels.push(`${relsPath}:${candidateTarget}`);
            continue;
          }

          const resolvedDecoded = resolveOpcTarget(sourceDir, decodedTarget);
          const resolvedRaw = resolveOpcTarget(sourceDir, withoutFragment);
          if (resolvedDecoded === null || resolvedRaw === null) {
            brokenRels.push(`${relsPath}:${candidateTarget}`);
            continue;
          }

          const targetEntry =
            zip.files[resolvedDecoded] ?? (resolvedRaw !== resolvedDecoded ? zip.files[resolvedRaw] : undefined);
          if (!targetEntry || targetEntry.dir) {
            brokenRels.push(`${relsPath}:${candidateTarget}`);
          }
        }
      });
    } catch (err) {
      malformedParts.push(relsPath);
      brokenRels.push(`${relsPath}:malformed-xml`);
      errors.push(`Malformed XML in ${relsPath}: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
  }

  let nativeTables = 0;
  let tableRowCount = 0;
  let bidiVisualCount = 0;
  let tblHeaderCount = 0;
  let cantSplitRows = 0;
  let rowsWithoutCantSplit = 0;
  let paragraphCount = 0;
  let inlineBidiParagraphs = 0;

  if (zip.files["word/document.xml"] && !zip.files["word/document.xml"]!.dir) {
    const docXml = await readBoundedXml("word/document.xml");
    if (docXml !== null) {
      try {
        const docRoot = parseXmlDocument(docXml);
        if (docRoot.localName !== "document" || !isWmlNamespace(docRoot.namespaceUri)) {
          malformedParts.push("word/document.xml");
          errors.push(`Invalid word/document.xml root element <${docRoot.rawName}>`);
        } else {
          walkElements(docRoot, el => {
            if (!isWmlNamespace(el.namespaceUri)) return;
            if (el.localName === "tbl") {
              nativeTables += 1;
              for (const row of collectDirectTableRows(el)) {
                tableRowCount += 1;
                if (rowHasCantSplit(row)) {
                  cantSplitRows += 1;
                } else {
                  rowsWithoutCantSplit += 1;
                }
              }
            } else if (el.localName === "bidiVisual" && isOoxmlToggleOn(el)) {
              bidiVisualCount += 1;
            } else if (el.localName === "tblHeader" && isOoxmlToggleOn(el)) {
              tblHeaderCount += 1;
            } else if (el.localName === "p") {
              paragraphCount += 1;
              if (paragraphHasBidi(el)) {
                inlineBidiParagraphs += 1;
              }
            }
          });
        }
      } catch (err) {
        malformedParts.push("word/document.xml");
        errors.push(`Malformed XML in word/document.xml: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  let stylesHasBidiDefaults = false;
  if (zip.files["word/styles.xml"] && !zip.files["word/styles.xml"]!.dir) {
    const stylesXml = await readBoundedXml("word/styles.xml");
    if (stylesXml !== null) {
      try {
        const stylesRoot = parseXmlDocument(stylesXml);
        if (stylesRoot.localName !== "styles" || !isWmlNamespace(stylesRoot.namespaceUri)) {
          malformedParts.push("word/styles.xml");
          errors.push(`Invalid word/styles.xml root element <${stylesRoot.rawName}>`);
        } else {
          walkElements(stylesRoot, el => {
            if (
              isWmlNamespace(el.namespaceUri) &&
              (el.localName === "bidi" || el.localName === "rtl") &&
              isOoxmlToggleOn(el)
            ) {
              stylesHasBidiDefaults = true;
            }
          });
        }
      } catch (err) {
        malformedParts.push("word/styles.xml");
        errors.push(`Malformed XML in word/styles.xml: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  let hasEmbedTrueTypeFonts = false;
  if (zip.files["word/settings.xml"] && !zip.files["word/settings.xml"]!.dir) {
    const settingsXml = await readBoundedXml("word/settings.xml");
    if (settingsXml !== null) {
      try {
        const settingsRoot = parseXmlDocument(settingsXml);
        if (settingsRoot.localName !== "settings" || !isWmlNamespace(settingsRoot.namespaceUri)) {
          malformedParts.push("word/settings.xml");
          errors.push(`Invalid word/settings.xml root element <${settingsRoot.rawName}>`);
        } else {
          walkElements(settingsRoot, el => {
            if (
              isWmlNamespace(el.namespaceUri) &&
              el.localName === "embedTrueTypeFonts" &&
              isOoxmlToggleOn(el)
            ) {
              hasEmbedTrueTypeFonts = true;
            }
          });
        }
      } catch (err) {
        malformedParts.push("word/settings.xml");
        errors.push(`Malformed XML in word/settings.xml: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  const embeddedFontFiles = allEntryNames.filter(name => !zip.files[name]?.dir && isEmbeddedOdttf(name));
  const hasVbaMacro = hasMacroContentType || allEntryNames.some(isVbaProjectBin);

  if (missingParts.length) errors.push(`Missing required DOCX parts: ${missingParts.join(", ")}`);
  if (brokenRels.length) errors.push(`Broken internal relationships: ${brokenRels.join(", ")}`);
  if (externalRels.length) errors.push(`Disallowed external relationships: ${externalRels.join(", ")}`);
  if (hasVbaMacro) errors.push("Forbidden VBA macro binary (vbaProject.bin) detected");
  if (paragraphCount > 0 && inlineBidiParagraphs === 0 && !stylesHasBidiDefaults) {
    errors.push("Document lacks RTL/bidi paragraph or style defaults");
  }
  if (nativeTables > 0 && bidiVisualCount === 0) {
    errors.push("Native table missing <w:bidiVisual/>");
  }
  if (options?.expectTableHeader && nativeTables > 0 && tblHeaderCount === 0) {
    errors.push("Native table missing <w:tblHeader/>");
  }
  if (options?.expectCantSplit && nativeTables > 0) {
    if (tableRowCount === 0 || cantSplitRows === 0) {
      errors.push("Native table missing <w:cantSplit/> rows");
    } else if (rowsWithoutCantSplit > 0) {
      errors.push(`Native table has ${rowsWithoutCantSplit} row(s) missing <w:cantSplit/>`);
    }
  }
  if (options?.expectEmbeddedFonts && (embeddedFontFiles.length === 0 || !hasEmbedTrueTypeFonts)) {
    errors.push("Expected embedded .odttf fonts and <w:embedTrueTypeFonts/> in word/settings.xml");
  }

  return {
    valid: errors.length === 0,
    missingParts: [...missingParts],
    brokenRels,
    externalRels,
    malformedParts,
    nativeTables,
    tableRowCount,
    bidiVisualCount,
    tblHeaderCount,
    cantSplitRows,
    rowsWithoutCantSplit,
    paragraphCount,
    inlineBidiParagraphs,
    stylesHasBidiDefaults,
    embeddedFontFiles,
    hasEmbedTrueTypeFonts,
    hasVbaMacro,
    errors,
  };
}
