import { createHash } from "node:crypto";
import sharp from "sharp";

/**
 * A school's logo or letterhead, made the right size for paper.
 *
 * Schools upload whatever their designer sent: one letterhead was a 2170-px
 * PNG of 1.6 MB, and logos of 1–1.8 MB are common. Embedded as they are, a
 * one-page results sheet came out at 1.2 MB — slow to make, slow to download
 * on a school connection, slow for the preview to draw. A letterhead printed
 * across A4 needs no more than 1800 px; a logo printed at 46 pt needs 300.
 * The stored original is never changed.
 */
export type PrintImageKind = "banner" | "logo" | "webLogo";

const LOGO_PX: Record<Exclude<PrintImageKind, "banner">, number> = {
  logo: 300,
  // Every page header, the login screen and in-browser printouts draw the
  // logo; 512 is sharp at all of those sizes.
  webLogo: 512,
};

const cache = new Map<string, Buffer>();
const MAX_CACHED = 64;

async function shrink(buf: Buffer, kind: PrintImageKind): Promise<Buffer> {
  const img = sharp(buf, { failOn: "none" }).rotate();
  if (kind === "banner") {
    // A letterhead sits on white paper, so its transparency can be flattened.
    return img
      .resize({ width: 1800, withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 85, mozjpeg: true })
      .toBuffer();
  }
  const meta = await sharp(buf, { failOn: "none" }).metadata();
  const px = LOGO_PX[kind];
  const sized = img.resize({ width: px, height: px, fit: "inside", withoutEnlargement: true });
  // A logo may be drawn on a coloured card, so its transparency is kept.
  return meta.hasAlpha
    ? // A 256-colour palette at this size is indistinguishable for a crest
      // and a quarter of the bytes.
      sized.png({ palette: true, quality: 90, compressionLevel: 9 }).toBuffer()
    : sized.jpeg({ quality: 88, mozjpeg: true }).toBuffer();
}

export async function printImage(
  buf: Buffer | null | undefined,
  kind: PrintImageKind,
): Promise<Buffer | null> {
  if (!buf || buf.length === 0) return buf ?? null;
  const key = `${kind}:${createHash("sha1").update(buf).digest("base64url")}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let out: Buffer;
  try {
    const small = await shrink(buf, kind);
    out = small.length < buf.length ? small : buf;
  } catch {
    out = buf; // unreadable to sharp: let the PDF code decide, as before
  }
  if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value as string);
  cache.set(key, out);
  return out;
}

/** The MIME type of what printImage returned. */
export function imageMime(buf: Buffer, fallback: string): string {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return "image/jpeg";
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50) return "image/png";
  return fallback;
}

/**
 * Send a school image so browsers keep it: every page asks for the logo, and
 * after five minutes the browser revalidates with the ETag and gets a
 * bodiless 304 unless the school changed it.
 */
export function sendImage(
  req: { headers: Record<string, string | string[] | undefined> },
  res: {
    setHeader(name: string, value: string): unknown;
    status(code: number): { end(): unknown };
    send(body: Buffer): unknown;
  },
  buffer: Buffer,
  contentType: string,
): void {
  const etag = `"${createHash("sha1").update(buffer).digest("base64url")}"`;
  res.setHeader("Content-Type", contentType);
  res.setHeader("Cache-Control", "public, max-age=300");
  res.setHeader("ETag", etag);
  if (req.headers["if-none-match"] === etag) {
    res.status(304).end();
    return;
  }
  res.send(buffer);
}
