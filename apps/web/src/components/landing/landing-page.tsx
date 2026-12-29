"use client";

/* eslint-disable @next/next/no-img-element --
   The pictures here are already made in the right sizes; Next's resizer would
   only add a slow first request to each. */

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent } from "react";
import localFont from "next/font/local";
import { Menu } from "lucide-react";
import { LanguageSwitcher } from "@/components/ui/language-switcher";
import { LogoMarquee } from "@/components/landing/logo-marquee";
import { LANDING, type LandingContent } from "@/components/landing/content";
import mark from "@/components/landing/pictures/mark.webp";
import { fetchPictures, picture, type PictureName } from "@/components/landing/pictures";
import { useI18n } from "@/lib/i18n/provider";
import s from "./landing.module.css";

const outfit = localFont({
  src: "./fonts/outfit-latin.woff2",
  weight: "100 900",
  variable: "--font-outfit",
  display: "swap",
  // The stand-in is Arial, which would draw all Arabic before Tajawal gets a turn.
  adjustFontFallback: false,
});

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
const WHATSAPP_URL = "https://wa.me/252613945791";
const PHONE = "+252 61 3945791";
const CONTACT_EMAIL = "info@ekulmis.com";

/** One screen for each service, or several phones. Same order as `services` in content.ts. */
const SERVICE_SHOTS: readonly (PictureName | readonly PictureName[])[] = [
  "ardayda",
  "macallin",
  "waxb",
  "xaadir",
  "lacag",
  "natiijo",
  ["w1", "w2", "w3", "t4"],
  "warbixin",
];

const HOURS = ["07:30", "08:15", "10:00", "15:00", "19:30"] as const;

/** The little squares that fly off the logo. Fixed numbers, so the server and the browser draw the same ones. */
function squares(count: number, seed: number) {
  let n = seed;
  const next = (a: number, b: number) => {
    n = (n * 9301 + 49297) % 233280;
    return a + ((b - a) * n) / 233280;
  };
  return Array.from({ length: count }, (_, i) => {
    const yellow = i % 9 === 4;
    const size = `${next(12, 50).toFixed(0)}px`;
    return {
      left: `${next(0, 97).toFixed(1)}%`,
      top: `${next(2, 94).toFixed(1)}%`,
      width: size,
      height: size,
      background: yellow ? "#ffd400" : ["#57bdff", "#8fd8ff", "#2f8dff"][i % 3],
      opacity: yellow ? 1 : Number(next(0.55, 1).toFixed(2)),
      "--x": `${next(-26, 26).toFixed(0)}px`,
      "--y": `${next(-44, -12).toFixed(0)}px`,
      "--d": `${next(4, 9).toFixed(1)}s`,
    } as React.CSSProperties;
  });
}
const HERO_SQUARES = squares(30, 11);
const CONTACT_SQUARES = squares(14, 29);

function Squares({ list }: { list: React.CSSProperties[] }) {
  return (
    <div className={s.squares} aria-hidden>
      {list.map((style, i) => (
        <i key={i} style={style} />
      ))}
    </div>
  );
}

function WhatsAppMark() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm5.3 13.9c-.2.7-1.3 1.3-1.9 1.3-1.7 0-4.1-1-6-3.2-1.5-1.7-2.1-3.3-2.1-4.5 0-1.1.8-2.2 1.4-2.3.5-.1.9 0 1.1.5l.8 1.8c.1.3 0 .5-.6 1.3.5 1.2 2 2.7 3.4 3.2.8-1 1-1.1 1.3-1l1.9.9c.6.3.8.7.7 2Z" />
    </svg>
  );
}

function Hexagon() {
  return (
    <svg className={s.hexagon} viewBox="0 0 200 212" aria-hidden>
      <path
        d="M100 8 187 51 193 148 100 204 7 148 13 51Z"
        fill="#1f7dff"
        stroke="#1f7dff"
        strokeWidth="14"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Phone({ src, alt = "", className = "", style }: { src: PictureName; alt?: string; className?: string; style?: React.CSSProperties }) {
  return (
    <div className={`${s.phone} ${className}`} style={style}>
      <img {...picture(src)} alt={alt} />
    </div>
  );
}

/** The ground under the day: a school, and houses with their lights on by evening. */
function Ground() {
  const house = (x: number, y: number, w: number, h: number, lit = false) => (
    <g key={x}>
      <path d={`M${x} ${y}h${w}v${h}h-${w}Z`} fill="#0b3f9e" />
      {Array.from({ length: Math.floor(w / 22) }, (_, i) => (
        <rect
          key={i}
          x={x + 8 + i * 22}
          y={y + 11}
          width="10"
          height="13"
          fill={lit && i % 3 !== 1 ? "#ffd400" : "#7fc4ff"}
        />
      ))}
    </g>
  );
  return (
    <svg className={s.ground} viewBox="0 0 1440 150" preserveAspectRatio="none" aria-hidden>
      <path d="M0 96Q180 74 360 92T760 88T1130 94T1440 80V150H0Z" fill="#0b3f9e" />
      <path d="M0 122Q240 100 520 118T1010 116T1440 108V150H0Z" fill="#06184f" />
      {house(262, 74, 52, 40)}
      {house(592, 62, 280, 50)}
      {house(690, 36, 84, 60)}
      <path d="M732 36V4" stroke="#06184f" strokeWidth="2.5" />
      <path d="M733 5h30v18h-30Z" fill="#fff" />
      {house(1124, 66, 52, 44, true)}
      {house(1414, 60, 60, 40, true)}
    </svg>
  );
}

function Day({ c }: { c: LandingContent }) {
  const things = [
    <Phone key="0" src="t2" alt={c.day[0][0]} className={s.thing} />,
    <div key="1" className={`${s.phone} ${s.thing}`} style={{ "--t": "3deg" } as React.CSSProperties}>
      <div className={s.sms}>
        <b>{c.smsFrom}</b>
        {c.sms.map((m) => (
          <p key={m}>{m}</p>
        ))}
      </div>
    </div>,
    <div key="2" className={`${s.thing} ${s.payment}`} style={{ "--t": "-2deg" } as React.CSSProperties}>
      <img {...picture("pay")} alt={c.day[2][0]} />
    </div>,
    <Phone key="3" src="t4" alt={c.day[3][0]} className={s.thing} style={{ "--t": "2deg" } as React.CSSProperties} />,
    <Phone key="4" src="w4" alt={c.day[4][0]} className={s.thing} />,
  ];
  return (
    <section className={s.day} id="day">
      <div className={`${s.wrap} ${s.dayHead}`}>
        <h2>{c.dayTitle}</h2>
        <p className={s.lead}>{c.dayText}</p>
      </div>
      <div className={s.panorama} tabIndex={0} role="group" aria-label={c.dayTitle}>
        <div className={s.sky}>
          <i className={s.sun} style={{ insetInlineStart: "13.5%", top: 250, width: 150, height: 150, background: "#ffb45e" }} />
          <i className={s.sun} style={{ insetInlineStart: "53.3%", top: 24, width: 104, height: 104, background: "#ffe45c" }} />
          <i className={s.sun} style={{ insetInlineStart: "94%", top: 32, width: 48, height: 48, background: "#fdf6d8" }} />
          {HOURS.map((hour, i) => (
            <article key={hour} className={`${s.hour} ${i === 4 ? s.night : ""}`}>
              <b>{hour}</b>
              <h3>{c.day[i]![0]}</h3>
              <p>{c.day[i]![1]}</p>
              {things[i]}
            </article>
          ))}
          <Ground />
        </div>
      </div>
    </section>
  );
}

function Services({ c }: { c: LandingContent }) {
  const [active, setActive] = useState(0);
  const tabs = useRef<HTMLDivElement>(null);
  const service = c.services[active]!;
  const shown = SERVICE_SHOTS[active]!;

  function choose(i: number) {
    setActive(i);
    const tab = tabs.current?.children[i] as HTMLElement | undefined;
    tab?.focus({ preventScroll: true });
    // Only sideways: scrollIntoView would also pull the page up or down.
    if (tab && tabs.current && tabs.current.scrollWidth > tabs.current.clientWidth) {
      const box = tabs.current.getBoundingClientRect();
      const at = tab.getBoundingClientRect();
      tabs.current.scrollBy({
        left: at.left + at.width / 2 - (box.left + box.width / 2),
        behavior: "smooth",
      });
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    const rtl = document.documentElement.dir === "rtl" ? -1 : 1;
    const step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: rtl, ArrowLeft: -rtl }[e.key];
    if (!step) return;
    e.preventDefault();
    choose((active + step + c.services.length) % c.services.length);
  }

  return (
    <section className={s.services} id="features">
      <div className={s.wrap}>
        <h2>{c.servicesTitle}</h2>
        <div className={s.explorer}>
          <div className={s.tabs} role="tablist" aria-label={c.nav.services} ref={tabs} onKeyDown={onKeyDown}>
            {c.services.map((item, i) => (
              <button
                key={SERVICE_SHOTS[i]!.toString()}
                type="button"
                role="tab"
                id={`service-${i}`}
                aria-selected={i === active}
                aria-controls="service-panel"
                tabIndex={i === active ? 0 : -1}
                onClick={() => choose(i)}
              >
                {item.name}
              </button>
            ))}
          </div>
          <div role="tabpanel" id="service-panel" aria-labelledby={`service-${active}`}>
            <div className={s.view}>
              {typeof shown === "string" ? (
                <img key={shown} {...picture(shown)} alt={service.name} />
              ) : (
                shown.map((p, i) => (
                  <Phone key={p} src={p} style={{ insetInlineStart: `${4 + i * 24}%`, top: i % 2 ? "20%" : "9%" }} />
                ))
              )}
            </div>
            <div className={`${s.points} ${service.points.length === 4 ? s.pairs : ""}`}>
              {service.points.map(([title, text]) => (
                <div key={title}>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** "https://Al-Noor.ekulmis.com/login" → "al-noor". */
function subdomainOf(typed: string, rootDomain: string): string {
  return typed
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split("/")[0]!
    .split(`.${rootDomain}`)[0]!
    .replace(/[^a-z0-9-]/g, "");
}

function SchoolAddress({ c, rootDomain }: { c: LandingContent; rootDomain: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState("");
  const [note, setNote] = useState<"hint" | "empty" | "checking" | "unknown">("hint");
  const school = subdomainOf(typed, rootDomain);

  async function open(e: FormEvent) {
    e.preventDefault();
    if (note === "checking") return;
    if (!school) {
      setNote("empty");
      input.current?.focus();
      return;
    }
    setNote("checking");
    // A mistyped address has no certificate, so the browser would answer with
    // a security warning. Only a clear "no such school" stops the visit: if
    // the check itself fails, the address may well be right.
    const known = await fetch(`${API_URL}/api/settings/branding`, {
      headers: { "x-tenant-subdomain": school },
      signal: AbortSignal.timeout(8000),
    }).then(
      (r) => r.status !== 404,
      () => true,
    );
    if (!known) {
      setNote("unknown");
      input.current?.focus();
      return;
    }
    window.location.assign(`https://${school}.${rootDomain}/login`);
  }

  const text = {
    hint: c.addressHint,
    empty: c.addressEmpty,
    checking: c.addressChecking,
    unknown: c.addressUnknown.replace("{address}", `\u2066${school}.${rootDomain}\u2069`),
  }[note];

  return (
    <>
      <form className={s.address} dir="ltr" onSubmit={open} noValidate>
        <label>
          <input
            ref={input}
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              setNote("hint");
            }}
            aria-label={c.addressLabel}
            aria-describedby="address-note"
            placeholder={c.addressExample}
            size={Math.max((typed || c.addressExample).length, 2)}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
          />
          <span>.{rootDomain}</span>
        </label>
        <button type="submit" className={s.button}>
          {c.addressGo}
        </button>
      </form>
      <p id="address-note" role="status" className={`${s.note} ${note === "unknown" || note === "empty" ? s.warn : ""}`}>
        {text}
      </p>
    </>
  );
}

export function LandingPage({ rootDomain }: { rootDomain: string }) {
  const { lang } = useI18n();
  const c = LANDING[lang];
  const tilt = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  const [settled, setSettled] = useState(false);

  // What is on screen comes first. Everything further down is fetched once
  // that has arrived, so it is ready before anyone scrolls or clicks to it.
  useEffect(() => {
    const rest = () => {
      setSettled(true);
      fetchPictures();
    };
    if (document.readyState === "complete") {
      rest();
      return;
    }
    window.addEventListener("load", rest, { once: true });
    return () => window.removeEventListener("load", rest);
  }, []);

  const links = [
    { href: "#day", text: c.nav.day },
    { href: "#features", text: c.nav.services },
    { href: "#start", text: c.nav.start },
    { href: "#contact", text: c.nav.contact },
  ];

  function lean(e: PointerEvent) {
    if (e.pointerType !== "mouse" || !tilt.current) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const x = (e.clientX / window.innerWidth - 0.5) * 7;
    const y = (0.5 - e.clientY / window.innerHeight) * 5;
    tilt.current.style.transform = `perspective(2200px) rotateY(${x}deg) rotateX(${y}deg)`;
  }

  return (
    <div className={`${s.page} ${outfit.variable}`}>
      <header className={s.header}>
        <div className={s.wrap}>
          <a className={s.logo} href="#home">
            <img src={mark.src} alt="" width={mark.width} height={mark.height} />
            eKulmis
          </a>
          <nav className={s.nav}>
            {links.map((l) => (
              <a key={l.href} href={l.href}>
                {l.text}
              </a>
            ))}
          </nav>
          <LanguageSwitcher className={s.language} />
          <a className={`${s.button} ${s.yellow}`} href="#address">
            {c.nav.login}
          </a>
          <details className={s.menu} ref={menu}>
            <summary aria-label={c.nav.menu}>
              <Menu aria-hidden />
            </summary>
            <div>
              {[...links, { href: "#address", text: c.nav.login }].map((l) => (
                <a key={l.href} href={l.href} onClick={() => menu.current?.removeAttribute("open")}>
                  {l.text}
                </a>
              ))}
            </div>
          </details>
        </div>
      </header>

      <main>
        <section className={s.hero} id="home" onPointerMove={lean}>
          <Hexagon />
          <Squares list={HERO_SQUARES} />
          <div className={s.wrap}>
            <div className={s.heroText}>
              <h1>{c.heroTitle}</h1>
              <p className={s.lead}>{c.heroText}</p>
              <div className={s.actions}>
                <a className={`${s.button} ${s.yellow}`} href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer">
                  <WhatsAppMark />
                  {c.whatsapp}
                </a>
                <a className={`${s.button} ${s.outline}`} href="#features">
                  {c.seeServices}
                </a>
              </div>
            </div>
          </div>
          <div className={s.stage} aria-hidden>
            <div className={s.tilt} ref={tilt}>
              <img className={s.dashboard} {...picture("dash")} alt="" fetchPriority="high" />
              <Phone src="w4" />
              <img className={s.idCard} {...picture("id1")} alt="" />
            </div>
          </div>
        </section>

        <section className={s.schools}>
          <h2>{c.schools}</h2>
          <LogoMarquee all={settled} />
        </section>

        <Day c={c} />
        <Services c={c} />

        <section className={s.papers}>
          <div className={s.wrap}>
            <div>
              <h2>{c.papersTitle}</h2>
              <p className={s.lead}>{c.papersText}</p>
              <dl>
                {c.papers.map(([title, text]) => (
                  <div key={title}>
                    <dt>{title}</dt>
                    <dd>{text}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className={s.fan} aria-hidden>
              <img className={s.certificate} {...picture("cert")} alt="" loading="lazy" />
              <img className={s.report} {...picture("rcard")} alt="" loading="lazy" />
              <img className={s.card1} {...picture("id1")} alt="" loading="lazy" />
              <img className={s.card3} {...picture("id3")} alt="" loading="lazy" />
              <img className={s.card2} {...picture("id2")} alt="" loading="lazy" />
            </div>
          </div>
        </section>

        <section className={s.own} id="address">
          <div className={s.wrap}>
            <h2>{c.addressTitle}</h2>
            <p className={s.lead}>{c.addressText}</p>
            <SchoolAddress c={c} rootDomain={rootDomain} />
            <div className={s.four}>
              {c.safety.map(([title, text]) => (
                <div key={title}>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className={s.start} id="start">
          <div className={s.wrap}>
            <h2>{c.startTitle}</h2>
            <ol>
              {c.steps.map(([title, text], i) => (
                <li key={title}>
                  <b aria-hidden>{i + 1}</b>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </li>
              ))}
            </ol>
            <div className={s.questions}>
              <h2>{c.faqTitle}</h2>
              <div>
                {c.faq.map(([question, answer], i) => (
                  <details key={question} open={i === 0}>
                    <summary>{question}</summary>
                    <p>{answer}</p>
                  </details>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className={s.contact} id="contact">
          <Hexagon />
          <Squares list={CONTACT_SQUARES} />
          <div className={s.wrap}>
            <div>
              <h2>{c.contactTitle}</h2>
              <p className={s.lead}>{c.contactText}</p>
            </div>
            <div>
              <a className={s.line} href={`tel:${PHONE.replace(/\s/g, "")}`}>
                <small>{c.phone}</small>
                <bdi dir="ltr">{PHONE}</bdi>
              </a>
              <a className={s.line} href={`mailto:${CONTACT_EMAIL}`}>
                <small>{c.email}</small>
                <bdi dir="ltr">{CONTACT_EMAIL}</bdi>
              </a>
              <a className={`${s.button} ${s.yellow}`} href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer">
                {c.whatsapp}
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className={s.footer}>
        <div className={s.wrap}>
          <a className={s.logo} href="#home">
            <img src={mark.src} alt="" width={mark.width} height={mark.height} />
            eKulmis
          </a>
          <span>{c.madeBy}</span>
          <span>
            © {new Date().getFullYear()} eKulmis. {c.rights}
          </span>
        </div>
      </footer>
    </div>
  );
}
