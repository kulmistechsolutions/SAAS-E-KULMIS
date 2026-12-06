import sharp from "sharp";
import { renderVariant, sendPhoto, variantKey } from "./photo-variants";

const phonePhoto = () =>
  sharp({
    create: { width: 3000, height: 4000, channels: 3, background: { r: 120, g: 80, b: 40 } },
  })
    .jpeg({ quality: 95 })
    .toBuffer();

describe("student photo variants", () => {
  it("makes a 256 square thumbnail from a phone-sized photo", async () => {
    const out = await renderVariant(await phonePhoto(), "thumb");
    const meta = await sharp(out).metadata();
    expect([meta.width, meta.height, meta.format]).toEqual([256, 256, "jpeg"]);
  });

  it("keeps the shape of the enlarged view, at most 1024 on a side", async () => {
    const meta = await sharp(await renderVariant(await phonePhoto(), "view")).metadata();
    expect([meta.width, meta.height]).toEqual([768, 1024]);
  });

  it("keeps variants beside the original", () => {
    expect(variantKey("s/students/x/photo.jpg", "thumb")).toBe("s/students/x/photo.jpg.thumb.jpg");
  });

  it("answers a repeat request for the same photo with 304", () => {
    const calls: string[] = [];
    const headers: Record<string, string> = {};
    const res = {
      setHeader: (k: string, v: string) => (headers[k] = v),
      status: (c: number) => ({ end: () => calls.push(String(c)) }),
      send: () => calls.push("200"),
    };
    const buf = Buffer.from("abc");
    sendPhoto({ headers: {} }, res, buf, "image/jpeg");
    sendPhoto({ headers: { "if-none-match": headers.ETag } }, res, buf, "image/jpeg");
    expect(calls).toEqual(["200", "304"]);
  });
});
