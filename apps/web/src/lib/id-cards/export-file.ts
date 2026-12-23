"use client";

import { PAGE_A4, paginate } from "./layout";
import { renderSheets, sheetCss, type PrintRequest } from "./print";

/**
 * The printed sheets as a file: PDF or Word.
 *
 * Each A4 sheet is drawn by the browser from the very markup Print uses and
 * placed in the file as one full-page picture. Rebuilding the cards out of
 * Word's own text boxes would move things; a picture cannot, on any computer
 * or printer, whatever fonts it has.
 */

const DPI = 300;
const PX_PER_MM = 96 / 25.4;
const PT_PER_MM = 72 / 25.4;
const EMU_PER_MM = 36000;

interface SheetImage {
  bytes: Uint8Array;
  width: number;
  height: number;
}

async function drawSheet(html: string, css: string): Promise<SheetImage> {
  const cssW = PAGE_A4.width * PX_PER_MM;
  const cssH = PAGE_A4.height * PX_PER_MM;
  const width = Math.round((PAGE_A4.width / 25.4) * DPI);
  const height = Math.round((PAGE_A4.height / 25.4) * DPI);

  // Parsed and written back out as XML, because an SVG refuses the loose
  // markup (<br>, unclosed tags) that a page accepts.
  const doc = new DOMParser().parseFromString(
    `<!DOCTYPE html><html><body><div id="r"><style></style>${html}</div></body></html>`,
    "text/html",
  );
  const root = doc.getElementById("r")!;
  root.querySelector("style")!.textContent = css;
  const xhtml = new XMLSerializer().serializeToString(root);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${cssW} ${cssH}">` +
    `<foreignObject x="0" y="0" width="${cssW}" height="${cssH}">${xhtml}</foreignObject></svg>`;

  const img = new Image();
  // A data URL, not a blob URL: Chrome will not let a canvas be read back
  // after drawing the latter.
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext("2d");
  if (!g) throw new Error("Canvas is not available");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, width, height);
  g.drawImage(img, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.95));
  canvas.width = 0; // hand the memory back before the next sheet
  if (!blob) throw new Error("Could not draw the sheet");
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height };
}

async function drawSheets(
  req: PrintRequest,
  onProgress?: (done: number, total: number) => void,
): Promise<SheetImage[]> {
  const css = sheetCss(req.grid, req.cutLines);
  const pages = paginate(req.contexts, req.grid.perPage);
  const out: SheetImage[] = [];
  for (const page of pages) {
    out.push(
      await drawSheet(renderSheets(page, req.design, req.grid, { cutLines: req.cutLines }), css),
    );
    onProgress?.(out.length, pages.length);
  }
  return out;
}

const utf8 = (s: string) => new TextEncoder().encode(s);

function buildPdf(sheets: SheetImage[]): Blob {
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let size = 0;
  const put = (b: Uint8Array | string) => {
    const bytes = typeof b === "string" ? utf8(b) : b;
    parts.push(bytes);
    size += bytes.length;
  };
  const object = (id: number, body: () => void) => {
    offsets[id] = size;
    put(`${id} 0 obj\n`);
    body();
    put("\nendobj\n");
  };

  const w = (PAGE_A4.width * PT_PER_MM).toFixed(3);
  const h = (PAGE_A4.height * PT_PER_MM).toFixed(3);
  put("%PDF-1.4\n");
  object(1, () => put("<< /Type /Catalog /Pages 2 0 R >>"));
  object(2, () =>
    put(
      `<< /Type /Pages /Count ${sheets.length} /Kids [${sheets.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] >>`,
    ),
  );
  sheets.forEach((s, i) => {
    const id = 3 + i * 3;
    const draw = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
    object(id, () =>
      put(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`,
      ),
    );
    object(id + 1, () => put(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`));
    object(id + 2, () => {
      put(
        `<< /Type /XObject /Subtype /Image /Width ${s.width} /Height ${s.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${s.bytes.length} >>\nstream\n`,
      );
      put(s.bytes);
      put("\nendstream");
    });
  });
  const start = size;
  const count = 3 + sheets.length * 3;
  put(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let id = 1; id < count; id++) put(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  put(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(parts as BlobPart[], { type: "application/pdf" });
}

let crcTable: Uint32Array | null = null;
function crc32(b: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]!) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A .docx is a zip. The pictures are already compressed, so nothing is deflated. */
function zip(files: { name: string; data: Uint8Array }[], type: string): Blob {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = utf8(f.name);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(12, 0x21, true); // 1 Jan 1980: a zip date may not be zero
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, f.data);

    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint16(14, 0x21, true);
    dir.setUint32(16, crc, true);
    dir.setUint32(20, f.data.length, true);
    dir.setUint32(24, f.data.length, true);
    dir.setUint16(28, name.length, true);
    dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const dirSize = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, dirSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)] as BlobPart[], { type });
}

function buildDocx(sheets: SheetImage[]): Blob {
  const cx = PAGE_A4.width * EMU_PER_MM;
  const cy = PAGE_A4.height * EMU_PER_MM;
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

  // Anchored to the page corner, so Word's margins and paragraph spacing have
  // no say in where a sheet lands and no blank page follows the last one.
  const page = (i: number) =>
    `<w:p><w:pPr>${i ? "<w:pageBreakBefore/>" : ""}<w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr><w:r><w:drawing>` +
    `<wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${i + 1}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">` +
    `<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionH>` +
    `<wp:positionV relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionV>` +
    `<wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/>` +
    `<wp:docPr id="${i + 1}" name="Cards ${i + 1}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>` +
    `<pic:nvPicPr><pic:cNvPr id="${i + 1}" name="sheet${i + 1}.jpg"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="rId${i + 1}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r></w:p>`;

  const document =
    `${xml}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${rel}" ` +
    `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
    `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>` +
    sheets.map((_, i) => page(i)).join("") +
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="567" w:right="567" w:bottom="567" w:left="567" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>` +
    `</w:body></w:document>`;

  return zip(
    [
      {
        name: "[Content_Types].xml",
        data: utf8(
          `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
        ),
      },
      {
        name: "_rels/.rels",
        data: utf8(
          `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="word/document.xml"/></Relationships>`,
        ),
      },
      { name: "word/document.xml", data: utf8(document) },
      {
        name: "word/_rels/document.xml.rels",
        data: utf8(
          `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
            .map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/image" Target="media/sheet${i + 1}.jpg"/>`)
            .join("")}</Relationships>`,
        ),
      },
      ...sheets.map((s, i) => ({ name: `word/media/sheet${i + 1}.jpg`, data: s.bytes })),
    ],
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  );
}

export type CardFileKind = "pdf" | "docx";

export async function buildCardsFile(
  req: PrintRequest,
  kind: CardFileKind,
  onProgress?: (done: number, total: number) => void,
): Promise<Blob> {
  const sheets = await drawSheets(req, onProgress);
  return kind === "pdf" ? buildPdf(sheets) : buildDocx(sheets);
}

/** Build the file and hand it to the browser as a download. */
export async function downloadCardsFile(
  req: PrintRequest,
  kind: CardFileKind,
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  const url = URL.createObjectURL(await buildCardsFile(req, kind, onProgress));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${(req.title ?? "ID Cards").replace(/[\\/:*?"<>|]+/g, "-")}.${kind}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
