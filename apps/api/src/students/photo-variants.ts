import { createHash } from "node:crypto";
import sharp from "sharp";

/**
 * Smaller copies of a student photo, made once and kept beside the original.
 *
 * Photos arrive straight off a phone: at one school the median was 600 KB and
 * some were 2 MB. A class list draws forty 40-pixel avatars, and each one was
 * downloading the full photo — tens of megabytes on a school connection,
 * which is why faces appeared a minute after the list. The original is never
 * touched: it is what the school uploaded, and an ID card may still want it.
 */
export type PhotoVariant = "thumb" | "view";

const SPEC: Record<PhotoVariant, { size: number; quality: number; square: boolean }> = {
  // Avatars are at most 128 CSS pixels; 256 keeps them sharp on a phone.
  thumb: { size: 256, quality: 78, square: true },
  // The enlarged view and the profile page.
  view: { size: 1024, quality: 82, square: false },
};

export function isPhotoVariant(v: unknown): v is PhotoVariant {
  return v === "thumb" || v === "view";
}

/** Where a variant of the photo stored at `key` lives. */
export function variantKey(key: string, variant: PhotoVariant): string {
  return `${key}.${variant}.jpg`;
}

export const ALL_VARIANTS: PhotoVariant[] = ["thumb", "view"];

export async function renderVariant(
  original: Buffer,
  variant: PhotoVariant,
): Promise<Buffer> {
  const { size, quality, square } = SPEC[variant];
  return sharp(original, { failOn: "none" })
    .rotate() // honour the phone's orientation before EXIF is dropped
    .resize(
      square
        ? { width: size, height: size, fit: "cover", position: "attention" }
        : { width: size, height: size, fit: "inside", withoutEnlargement: true },
    )
    .flatten({ background: "#ffffff" })
    .jpeg({ quality, mozjpeg: true })
    .toBuffer();
}

/**
 * Send a photo so the browser keeps it. A list reopened within ten minutes
 * draws its faces from cache; after that the browser asks again with the
 * ETag and gets a bodiless 304 unless the photo really changed.
 */
export function sendPhoto(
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
  res.setHeader("Cache-Control", "private, max-age=600");
  res.setHeader("ETag", etag);
  if (req.headers["if-none-match"] === etag) {
    res.status(304).end();
    return;
  }
  res.send(buffer);
}
