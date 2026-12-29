import type { StaticImageData } from "next/image";

import dash from "./pictures/dash.webp";
import dashS from "./pictures/dash-s.webp";
import id1 from "./pictures/id1.webp";
import id1S from "./pictures/id1-s.webp";
import id2 from "./pictures/id2.webp";
import id2S from "./pictures/id2-s.webp";
import id3 from "./pictures/id3.webp";
import id3S from "./pictures/id3-s.webp";
import cert from "./pictures/cert.webp";
import certS from "./pictures/cert-s.webp";
import rcard from "./pictures/rcard.webp";
import rcardS from "./pictures/rcard-s.webp";
import pay from "./pictures/pay.webp";
import payS from "./pictures/pay-s.webp";
import t2 from "./pictures/t2.webp";
import t2S from "./pictures/t2-s.webp";
import t4 from "./pictures/t4.webp";
import t4S from "./pictures/t4-s.webp";
import w1 from "./pictures/w1.webp";
import w1S from "./pictures/w1-s.webp";
import w2 from "./pictures/w2.webp";
import w2S from "./pictures/w2-s.webp";
import w3 from "./pictures/w3.webp";
import w3S from "./pictures/w3-s.webp";
import w4 from "./pictures/w4.webp";
import w4S from "./pictures/w4-s.webp";
import ardayda from "./pictures/ardayda.webp";
import ardaydaS from "./pictures/ardayda-s.webp";
import macallin from "./pictures/macallin.webp";
import macallinS from "./pictures/macallin-s.webp";
import waxb from "./pictures/waxb.webp";
import waxbS from "./pictures/waxb-s.webp";
import xaadir from "./pictures/xaadir.webp";
import xaadirS from "./pictures/xaadir-s.webp";
import lacag from "./pictures/lacag.webp";
import lacagS from "./pictures/lacag-s.webp";
import natiijo from "./pictures/natiijo.webp";
import natiijoS from "./pictures/natiijo-s.webp";
import warbixin from "./pictures/warbixin.webp";
import warbixinS from "./pictures/warbixin-s.webp";

/**
 * The pictures of the front page, each in two widths.
 *
 * They are imported rather than linked from /public, because an imported
 * picture gets a name that changes with its content: the browser may then keep
 * it for good and never ask again. (Files in /public are asked about on every
 * visit.) The import also carries a tiny blurred copy, shown until the real
 * picture arrives.
 */
interface Picture {
  big: StaticImageData;
  small: StaticImageData;
  /** How wide it is drawn, so the browser can choose between the two. */
  sizes: string;
}

const PHONE = "(max-width: 860px) 40vw, 268px";
const SERVICE = "(max-width: 860px) 140vw, 65vw";
const CARD = "(max-width: 860px) 25vw, 14vw";

export const PICTURES = {
  dash: { big: dash, small: dashS, sizes: "(max-width: 860px) 95vw, 60vw" },
  id1: { big: id1, small: id1S, sizes: CARD },
  id2: { big: id2, small: id2S, sizes: CARD },
  id3: { big: id3, small: id3S, sizes: CARD },
  cert: { big: cert, small: certS, sizes: "(max-width: 860px) 70vw, 40vw" },
  rcard: { big: rcard, small: rcardS, sizes: "(max-width: 860px) 45vw, 25vw" },
  pay: { big: pay, small: payS, sizes: "264px" },
  t2: { big: t2, small: t2S, sizes: PHONE },
  t4: { big: t4, small: t4S, sizes: PHONE },
  w1: { big: w1, small: w1S, sizes: PHONE },
  w2: { big: w2, small: w2S, sizes: PHONE },
  w3: { big: w3, small: w3S, sizes: PHONE },
  w4: { big: w4, small: w4S, sizes: PHONE },
  ardayda: { big: ardayda, small: ardaydaS, sizes: SERVICE },
  macallin: { big: macallin, small: macallinS, sizes: SERVICE },
  waxb: { big: waxb, small: waxbS, sizes: SERVICE },
  xaadir: { big: xaadir, small: xaadirS, sizes: SERVICE },
  lacag: { big: lacag, small: lacagS, sizes: SERVICE },
  natiijo: { big: natiijo, small: natiijoS, sizes: SERVICE },
  warbixin: { big: warbixin, small: warbixinS, sizes: SERVICE },
} satisfies Record<string, Picture>;

export type PictureName = keyof typeof PICTURES;

/** What an <img> needs for one of the pictures. */
export function picture(name: PictureName) {
  const { big, small, sizes } = PICTURES[name];
  return {
    src: big.src,
    srcSet: `${small.src} ${small.width}w, ${big.src} ${big.width}w`,
    sizes,
    width: big.width,
    height: big.height,
    style: {
      background: `#dbe6fb url("${small.blurDataURL}") center / 100% 100% no-repeat`,
    },
  };
}

/** Fetches every picture before it is asked for, in the order the page shows them. */
export function fetchPictures() {
  const order: PictureName[] = [
    "ardayda", "t2", "pay", "t4", "cert", "rcard", "id2", "id3",
    "macallin", "waxb", "xaadir", "lacag", "natiijo", "w1", "w2", "w3", "warbixin",
  ];
  for (const name of order) {
    const img = new Image();
    const { srcSet, sizes, src } = picture(name);
    img.fetchPriority = "low";
    img.sizes = sizes;
    img.srcset = srcSet;
    img.src = src;
  }
}
