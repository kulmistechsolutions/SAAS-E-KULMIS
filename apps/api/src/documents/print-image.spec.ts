import sharp from "sharp";
import { imageMime, printImage } from "./print-image";

const png = (w: number, h: number) =>
  sharp({ create: { width: w, height: h, channels: 4, background: { r: 10, g: 60, b: 200, alpha: 0.5 } } })
    .png({ compressionLevel: 0 })
    .toBuffer();

describe("school images are made the right size for their use", () => {
  it("a letterhead becomes a page-wide JPEG", async () => {
    const out = (await printImage(await png(3000, 600), "banner"))!;
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(1800);
    expect(imageMime(out, "x")).toBe("image/jpeg");
  });

  it("a logo keeps its transparency and shrinks to its print size", async () => {
    const out = (await printImage(await png(1254, 1254), "logo"))!;
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("png");
    expect(meta.hasAlpha).toBe(true);
    expect(meta.width).toBe(300);
  });

  it("a small image is left as it was, and junk is passed through", async () => {
    const small = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#fff" } }).jpeg().toBuffer();
    expect(await printImage(small, "webLogo")).toBe(small);
    const junk = Buffer.from("not an image");
    expect(await printImage(junk, "logo")).toBe(junk);
    expect(await printImage(null, "logo")).toBeNull();
  });
});
