import sharp from "sharp";
import { buildAppIcon } from "./app-icon";
import { withoutProductName } from "./product-name";

describe("a school's app icon", () => {
  const wide = () =>
    sharp({ create: { width: 400, height: 100, channels: 4, background: "#ff0000" } }).png().toBuffer();
  const pixel = async (png: Buffer, x: number, y: number) =>
    [...(await sharp(png).removeAlpha().extract({ left: x, top: y, width: 1, height: 1 }).raw().toBuffer())];

  it("is the logo, square, on white", async () => {
    const png = await buildAppIcon(await wide(), { size: 192, maskable: false });
    expect(await sharp(png).metadata()).toMatchObject({ width: 192, height: 192, format: "png" });
    expect(await pixel(png, 96, 96)).toEqual([255, 0, 0]);
    expect(await pixel(png, 96, 5)).toEqual([255, 255, 255]);
  });

  it("keeps a maskable logo inside what Android leaves", async () => {
    const png = await buildAppIcon(await wide(), { size: 192, maskable: true });
    expect(await pixel(png, 20, 96)).toEqual([255, 255, 255]);
  });

  it("still gives an icon without a logo, or with a broken one", async () => {
    for (const logo of [null, Buffer.from("not an image")]) {
      const png = await buildAppIcon(logo, { size: 64, maskable: false, color: "#0044cc" });
      expect(await pixel(png, 1, 1)).toEqual([0, 0x44, 0xcc]);
    }
  });
});

describe("the product's name left behind in a school's branding", () => {
  it("counts as not set", () => {
    const b = withoutProductName({
      name: "IQRA", brandLoginTitle: "eKulmis", brandFooterText: "© 2026 eKulmis. All rights reserved.",
    });
    expect(b).toEqual({ name: "IQRA", brandLoginTitle: null, brandFooterText: null });
  });

  it("leaves a school's own words alone", () => {
    const own = { name: "Kulmis Academy", brandLoginTitle: "Kulmis Academy", brandFooterText: "© Kulmis Academy" };
    expect(withoutProductName(own)).toEqual(own);
  });
});
