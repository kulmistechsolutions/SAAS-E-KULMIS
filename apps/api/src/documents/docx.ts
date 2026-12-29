import { crc32, deflateRawSync } from "node:zlib";

/**
 * A Word file (.docx) written by hand: it is a zip of a few XML parts, and the
 * sheets we make need only paragraphs, tables and a picture. A real .docx
 * opens on phones and in Google Docs, where the older ".doc" web page does not.
 */

export function xml(s: string): string {
  return (
    s
      // Characters XML forbids would make Word call the whole file damaged.
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
  );
}

export function zip(files: { name: string; data: Buffer }[]): Buffer {
  const body: Buffer[] = [];
  const index: Buffer[] = [];
  let at = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const packed = deflateRawSync(f.data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6); // names are UTF-8
    head.writeUInt16LE(8, 8); // deflate
    head.writeUInt16LE(0, 10);
    head.writeUInt16LE(0x21, 12); // 1 Jan 1980: the same content makes the same file
    head.writeUInt32LE(crc32(f.data), 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(f.data.length, 22);
    head.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    head.copy(entry, 6, 4, 30);
    entry.writeUInt32LE(at, 42);
    body.push(head, name, packed);
    index.push(entry, name);
    at += head.length + name.length + packed.length;
  }
  const dir = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...body, dir, end]);
}

export interface DocxImage {
  data: Buffer;
  type: "png" | "jpeg";
  width: number;
  height: number;
}

const ARABIC = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

/** A run of text. `size` is in points. */
export function run(text: string, o: { size: number; bold?: boolean; color?: string }): string {
  const half = Math.round(o.size * 2);
  return (
    `<w:r><w:rPr>${o.bold ? "<w:b/><w:bCs/>" : ""}${o.color ? `<w:color w:val="${o.color}"/>` : ""}` +
    `<w:sz w:val="${half}"/><w:szCs w:val="${half}"/>${ARABIC.test(text) ? "<w:rtl/>" : ""}</w:rPr>` +
    `<w:t xml:space="preserve">${xml(text)}</w:t></w:r>`
  );
}

/** A paragraph. Distances are in points. */
export function para(
  inner: string,
  o: {
    align?: "left" | "center" | "right";
    before?: number;
    after?: number;
    newPage?: boolean;
    keepNext?: boolean;
    /** Exact line height. */
    line?: number;
  } = {},
): string {
  return (
    `<w:p><w:pPr>${o.keepNext ? "<w:keepNext/>" : ""}${o.newPage ? "<w:pageBreakBefore/>" : ""}` +
    `<w:spacing w:before="${Math.round((o.before ?? 0) * 20)}" w:after="${Math.round((o.after ?? 0) * 20)}"` +
    `${o.line ? ` w:line="${Math.round(o.line * 20)}" w:lineRule="exact"` : ""}/>` +
    `${o.align && o.align !== "left" ? `<w:jc w:val="${o.align}"/>` : ""}</w:pPr>${inner}</w:p>`
  );
}

let imageNo = 0;

/** A picture placed in a line of text; size in points. */
export function picture(relId: string, widthPt: number, heightPt: number): string {
  const cx = Math.round(widthPt * 12700);
  const cy = Math.round(heightPt * 12700);
  const id = (imageNo = (imageNo % 1_000_000) + 1);
  return (
    `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:docPr id="${id}" name="Letterhead ${id}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="letterhead"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
  );
}

export interface DocxCell {
  /** Points. */
  width: number;
  /** Paragraphs. */
  content: string;
  shade?: string;
}

/** A table. Row heights and widths are in points; the first `headRows` repeat on every page. */
export function table(
  rows: { height: number; cells: DocxCell[] }[],
  o: { headRows?: number; borders?: "all" | "box" | "none" } = {},
): string {
  const tw = (pt: number) => Math.round(pt * 20);
  const kind = o.borders ?? "all";
  const line = (n: string, on: boolean) =>
    `<w:${n} w:val="${on ? "single" : "nil"}"${on ? ' w:sz="6" w:space="0" w:color="334155"' : ""}/>`;
  const borders = [
    ...["top", "left", "bottom", "right"].map((n) => line(n, kind !== "none")),
    ...["insideH", "insideV"].map((n) => line(n, kind === "all")),
  ].join("");
  const widths = rows[0]!.cells.map((c) => c.width);
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${tw(widths.reduce((a, b) => a + b, 0))}" w:type="dxa"/>` +
    `<w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="fixed"/>` +
    `<w:tblCellMar><w:left w:w="70" w:type="dxa"/><w:right w:w="70" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
    `<w:tblGrid>${widths.map((x) => `<w:gridCol w:w="${tw(x)}"/>`).join("")}</w:tblGrid>` +
    rows
      .map(
        (r, i) =>
          `<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="${tw(r.height)}" w:hRule="exact"/>${
            i < (o.headRows ?? 0) ? "<w:tblHeader/>" : ""
          }</w:trPr>${r.cells
            .map(
              (c) =>
                `<w:tc><w:tcPr><w:tcW w:w="${tw(c.width)}" w:type="dxa"/>${
                  c.shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${c.shade}"/>` : ""
                }<w:vAlign w:val="center"/></w:tcPr>${c.content}</w:tc>`,
            )
            .join("")}</w:tr>`,
      )
      .join("") +
    `</w:tbl>`
  );
}

/** The finished file. `images` are named rId10, rId11… in the order given. */
export function docx(body: string, o: { marginPt: number; images?: DocxImage[] }): Buffer {
  const images = o.images ?? [];
  const m = Math.round(o.marginPt * 20);
  const head = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const pkg = "http://schemas.openxmlformats.org/package/2006";
  const word = "application/vnd.openxmlformats-officedocument.wordprocessingml";
  const text = (name: string, s: string) => ({ name, data: Buffer.from(head + s, "utf8") });
  return zip([
    text(
      "[Content_Types].xml",
      `<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>` +
        `<Override PartName="/word/document.xml" ContentType="${word}.document.main+xml"/>` +
        `<Override PartName="/word/styles.xml" ContentType="${word}.styles+xml"/></Types>`,
    ),
    text(
      "_rels/.rels",
      `<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="word/document.xml"/></Relationships>`,
    ),
    text(
      "word/_rels/document.xml.rels",
      `<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/styles" Target="styles.xml"/>${images
        .map((im, i) => `<Relationship Id="rId${10 + i}" Type="${rel}/image" Target="media/image${i + 1}.${im.type}"/>`)
        .join("")}</Relationships>`,
    ),
    text(
      "word/styles.xml",
      `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr>` +
        `<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial" w:eastAsia="Arial"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:rPrDefault>` +
        `<w:pPrDefault/></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`,
    ),
    text(
      "word/document.xml",
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${rel}" ` +
        `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
        `xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}` +
        `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="${m}" w:right="${m}" w:bottom="${m}" w:left="${m}" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>` +
        `</w:body></w:document>`,
    ),
    ...images.map((im, i) => ({ name: `word/media/image${i + 1}.${im.type}`, data: im.data })),
  ]);
}
