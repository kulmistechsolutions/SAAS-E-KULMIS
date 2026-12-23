import sharp from "sharp";

/** The sizes the web app asks for; anything else would be free work for a stranger. */
export const APP_ICON_SIZES = [64, 180, 192, 512] as const;

/** A graduation cap, for a school that has not uploaded a logo. Nobody's brand. */
function plainIcon(size: number, color: string): Buffer {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24">` +
      `<rect width="24" height="24" fill="${color}"/>` +
      `<g transform="translate(5.4 5.4) scale(0.55)" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">` +
      `<path d="M21.42 10.92a1 1 0 0 0-.02-1.84L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.83l8.57 3.91a2 2 0 0 0 1.66 0z"/>` +
      `<path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/></g></svg>`,
  );
}

/**
 * A school's own logo as a square app icon.
 *
 * On white, because a phone paints transparency black. A maskable icon is cut
 * to a circle by Android, so its logo stays inside the middle that is kept.
 */
export async function buildAppIcon(
  logo: Buffer | null,
  opts: { size: number; maskable: boolean; color?: string | null },
): Promise<Buffer> {
  const color = /^#[0-9a-fA-F]{6}$/.test(opts.color ?? "") ? opts.color! : "#334155";
  const plain = () => sharp(plainIcon(opts.size, color)).png().toBuffer();
  if (!logo) return plain();
  try {
    const inner = Math.round(opts.size * (opts.maskable ? 0.66 : 0.92));
    const art = await sharp(logo, { failOn: "none" })
      .rotate()
      .resize({ width: inner, height: inner, fit: "contain", background: "#ffffff00" })
      .png()
      .toBuffer();
    return await sharp({
      create: { width: opts.size, height: opts.size, channels: 3, background: "#ffffff" },
    })
      .composite([{ input: art, gravity: "centre" }])
      .png({ compressionLevel: 9 })
      .toBuffer();
  } catch {
    return plain(); // a damaged upload must not stop the app being installed
  }
}
