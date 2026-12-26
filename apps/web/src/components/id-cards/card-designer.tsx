"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  ChevronDown,
  ChevronUp,
  Copy,
  Droplets,
  Image as ImageIcon,
  ImagePlus,
  Minus,
  PenLine,
  QrCode,
  RotateCcw,
  Square,
  Trash2,
  Type,
  Upload,
  User,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import {
  FIELD_KEYS,
  FIELD_LABELS,
  borderHtml,
  clampElement,
  elementLabel,
  fieldText,
  newElementId,
  renderDesign,
  type CardDesign,
  type CardElement,
  type ElementType,
  type FieldKey,
} from "@/lib/id-cards/elements";
import type { CardContext } from "@/lib/id-cards/types";

const MM = 96 / 25.4;
/** Positions snap to this many millimetres, so items line up exactly. */
const SNAP = 0.5;

const snap = (v: number) => Math.round(v / SNAP) * SNAP;
const round1 = (v: number) => Math.round(v * 10) / 10;

interface Props {
  design: CardDesign;
  ctx: CardContext;
  /**
   * Receives an updater, not a value. Two edits landing in the same tick (add
   * Text then add Signature) would otherwise both derive from the same stale
   * design and the first would be silently discarded.
   */
  onChange: (updater: (prev: CardDesign) => CardDesign) => void;
  onReset: () => void;
  /** Drawn under every element — a certificate's frame. Not editable. */
  backgroundHtml?: string;
  /** The fields this document offers, with its own names for them. */
  fields?: { key: FieldKey; label: string }[];
  /** New items start this many times the card size (a certificate is ~4×). */
  presetScale?: number;
}

type DragState =
  | { mode: "move"; id: string; startX: number; startY: number; ox: number; oy: number }
  | { mode: "resize"; id: string; startX: number; startY: number; ow: number; oh: number }
  | null;

export function CardDesigner({
  design,
  ctx,
  onChange,
  onReset,
  backgroundHtml,
  fields,
  presetScale = 1,
}: Props) {
  const fieldLabel = (k: FieldKey) => fields?.find((f) => f.key === k)?.label ?? FIELD_LABELS[k];
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [scale, setScale] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState>(null);

  // Fit the canvas to the panel's width AND to the screen's height — a portrait
  // card scaled only to width runs past the bottom of the viewport, so you end
  // up scrolling to see the card you are editing.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const avail = el.getBoundingClientRect().width;
      const maxH = Math.max(320, window.innerHeight - 260);
      setScale(
        Math.min(3.4, avail / (design.width * MM), maxH / (design.height * MM)),
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [design.width, design.height]);

  const selected = design.elements.find((e) => e.id === selectedId) ?? null;

  const update = useCallback(
    (id: string, patch: Partial<CardElement>) => {
      onChange((d) => ({
        ...d,
        elements: d.elements.map((e) => (e.id === id ? clampElement({ ...e, ...patch }, d) : e)),
      }));
    },
    [onChange],
  );

  // ── Dragging ──
  useEffect(() => {
    if (scale <= 0) return;
    const perMm = MM * scale;

    const onMove = (ev: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      ev.preventDefault();
      const dx = (ev.clientX - d.startX) / perMm;
      const dy = (ev.clientY - d.startY) / perMm;
      if (d.mode === "move") {
        update(d.id, { x: snap(d.ox + dx), y: snap(d.oy + dy) });
      } else {
        const el = design.elements.find((e) => e.id === d.id);
        const w = Math.max(2, snap(d.ow + dx));
        update(
          d.id,
          el?.ratio
            ? { w, h: Math.max(1, Math.round((w / el.ratio) * 10) / 10) }
            : { w, h: Math.max(2, snap(d.oh + dy)) },
        );
      }
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [scale, update, design.elements]);

  // Arrow keys nudge the selection — finer control than a mouse gives.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (!selected) return;
      const t = ev.target as HTMLElement | null;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      const step = ev.shiftKey ? 2 : SNAP;
      const map: Record<string, [number, number]> = {
        ArrowLeft: [-step, 0], ArrowRight: [step, 0],
        ArrowUp: [0, -step], ArrowDown: [0, step],
      };
      const delta = map[ev.key];
      if (delta) {
        ev.preventDefault();
        update(selected.id, { x: selected.x + delta[0], y: selected.y + delta[1] });
      } else if (ev.key === "Delete" || ev.key === "Backspace") {
        ev.preventDefault();
        removeEl(selected.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, update]);

  function addEl(type: ElementType) {
    const base: CardElement = {
      id: newElementId(type),
      type,
      x: snap(design.width / 2 - 12),
      y: snap(design.height / 2 - 4),
      w: 24,
      h: 6,
    };
    const presets: Partial<Record<ElementType, Partial<CardElement>>> = {
      text: { text: "New text", fontSize: 5, color: "#0f172a", align: "left" },
      field: { field: "studentName", fontSize: 6, bold: true, color: "accentDark" },
      photo: { w: 20, h: 24, radius: 1.2, borderWidth: 0.4, borderColor: "accent" },
      logo: { w: 9, h: 9 },
      // Starts as a strip across the top, the usual place for a letterhead.
      image: { x: 0, y: 0, w: design.width, h: Math.round(design.width / 4.5), fit: "contain" },
      qr: { w: 10, h: 10 },
      signature: { w: 24, h: 7, fontSize: 3.8, color: "#64748b", align: "center", text: "" },
      box: { w: 26, h: 8, bg: "accent", radius: 1 },
      line: { w: 26, h: 0.3, borderColor: "#94a3b8" },
      watermark: {
        // Large, centred and very faint by default — a watermark should read as
        // texture behind the card, not compete with the student's details.
        w: Math.round(design.width * 0.7),
        h: Math.round(design.width * 0.7),
        x: snap(design.width * 0.15),
        y: snap((design.height - design.width * 0.7) / 2),
        opacity: 0.08,
      },
    };
    let el = clampElement({ ...base, ...(presets[type] ?? {}) }, design);
    // A certificate is many times a card's size; start new items in proportion.
    if (presetScale !== 1 && type !== "image" && type !== "watermark") {
      const k = presetScale;
      el = clampElement(
        {
          ...el,
          w: Math.round(el.w * k),
          h: Math.round(el.h * k * 10) / 10,
          x: snap(design.width / 2 - (el.w * k) / 2),
          y: snap(design.height / 2 - (el.h * k) / 2),
          fontSize: el.fontSize ? Math.round(el.fontSize * k * 10) / 10 : el.fontSize,
          ...(type === "field" && fields?.length ? { field: fields[0]!.key } : {}),
        },
        design,
      );
    }
    // A watermark belongs behind the content, so it goes to the front of the
    // list rather than on top of everything that is already there.
    onChange((d) => ({
      ...d,
      elements: type === "watermark" ? [el, ...d.elements] : [...d.elements, el],
    }));
    setSelectedId(el.id);
  }

  function removeEl(elId: string) {
    onChange((d) => ({ ...d, elements: d.elements.filter((e) => e.id !== elId) }));
    setSelectedId(null);
  }

  function duplicateEl(elId: string) {
    const src = design.elements.find((e) => e.id === elId);
    if (!src) return;
    const copy = clampElement(
      { ...src, id: newElementId(src.type), x: src.x + 2, y: src.y + 2 },
      design,
    );
    onChange((d) => ({ ...d, elements: [...d.elements, copy] }));
    setSelectedId(copy.id);
  }

  function reorder(elId: string, dir: 1 | -1) {
    onChange((d) => {
      const i = d.elements.findIndex((e) => e.id === elId);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= d.elements.length) return d;
      const next = [...d.elements];
      [next[i], next[j]] = [next[j], next[i]];
      return { ...d, elements: next };
    });
  }

  const cw = design.width * MM * scale;
  const ch = design.height * MM * scale;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
      {/* ── Canvas ── */}
      <div>
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <ToolBtn icon={Type} label="Text" onClick={() => addEl("text")} />
          <ToolBtn icon={User} label="Field" onClick={() => addEl("field")} />
          <ToolBtn icon={PenLine} label="Signature" onClick={() => addEl("signature")} />
          <ToolBtn icon={ImageIcon} label="Photo" onClick={() => addEl("photo")} />
          <ToolBtn icon={QrCode} label="QR" onClick={() => addEl("qr")} />
          <ToolBtn icon={ImagePlus} label="Image / Banner" onClick={() => addEl("image")} />
          <ToolBtn icon={Droplets} label="Watermark" onClick={() => addEl("watermark")} />
          <ToolBtn icon={Square} label="Box" onClick={() => addEl("box")} />
          <ToolBtn icon={Minus} label="Line" onClick={() => addEl("line")} />
          <button
            type="button"
            onClick={onReset}
            className="ms-auto inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs text-muted-foreground hover:bg-secondary/50"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset design
          </button>
        </div>

        <div ref={wrapRef} className="w-full">
          <div
            className="relative mx-auto select-none rounded-lg ring-1 ring-border"
            style={{ width: cw, height: ch, visibility: scale > 0 ? "visible" : "hidden" }}
            onMouseDown={() => setSelectedId(null)}
          >
            {/* The real card, drawn by the shared renderer. The `idc` class is
                what the print stylesheet targets, so the canvas and the printed
                card size their borders identically. */}
            <div
              className="idc pointer-events-none absolute left-0 top-0 origin-top-left overflow-hidden bg-white"
              style={{
                width: `${design.width}mm`,
                height: `${design.height}mm`,
                transform: `scale(${scale})`,
              }}
              dangerouslySetInnerHTML={{ __html: backgroundHtml !== undefined
                  ? backgroundHtml + renderDesign(design, ctx)
                  : renderDesign(design, ctx) + borderHtml(design, ctx.accent),
              }}
            />

            {/* Hit areas, one per element, in the same coordinate space. */}
            {design.elements.map((el) => {
              const on = el.id === selectedId;
              return (
                <div
                  key={el.id}
                  onMouseDown={(ev) => {
                    ev.stopPropagation();
                    setSelectedId(el.id);
                    dragRef.current = {
                      mode: "move", id: el.id,
                      startX: ev.clientX, startY: ev.clientY, ox: el.x, oy: el.y,
                    };
                  }}
                  className={cn(
                    "absolute cursor-move",
                    on ? "ring-2 ring-primary" : "hover:ring-1 hover:ring-primary/40",
                  )}
                  style={{
                    left: el.x * MM * scale,
                    top: el.y * MM * scale,
                    width: el.w * MM * scale,
                    height: el.h * MM * scale,
                  }}
                >
                  {on && (
                    <span
                      onMouseDown={(ev) => {
                        ev.stopPropagation();
                        dragRef.current = {
                          mode: "resize", id: el.id,
                          startX: ev.clientX, startY: ev.clientY, ow: el.w, oh: el.h,
                        };
                      }}
                      className="absolute -bottom-1 -right-1 h-2.5 w-2.5 cursor-nwse-resize rounded-sm border border-white bg-primary"
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
        <p className="mt-2 text-center text-xs text-muted-foreground">
          Drag to move · corner to resize · arrow keys to nudge · Delete to remove
        </p>
      </div>

      {/* ── Properties ── */}
      <div className="rounded-xl border bg-secondary/20 p-3">
        {!selected ? (
          <p className="py-8 text-center text-xs text-muted-foreground">
            Select an item on the card to edit it.
          </p>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-xs font-semibold">
                {selected.type === "field" ? fieldLabel(selected.field ?? "studentName") : elementLabel(selected)}
              </span>
              <div className="flex gap-1">
                <IconBtn title="Bring forward" onClick={() => reorder(selected.id, 1)}><ChevronUp className="h-3.5 w-3.5" /></IconBtn>
                <IconBtn title="Send back" onClick={() => reorder(selected.id, -1)}><ChevronDown className="h-3.5 w-3.5" /></IconBtn>
                <IconBtn title="Duplicate" onClick={() => duplicateEl(selected.id)}><Copy className="h-3.5 w-3.5" /></IconBtn>
                <IconBtn title="Delete" danger onClick={() => removeEl(selected.id)}><Trash2 className="h-3.5 w-3.5" /></IconBtn>
              </div>
            </div>

            {selected.type === "field" && (
              <div>
                <Label>Shows</Label>
                <Select
                  value={selected.field ?? "studentName"}
                  onChange={(e) => update(selected.id, { field: e.target.value as FieldKey })}
                >
                  {(fields ?? FIELD_KEYS.map((k) => ({ key: k, label: FIELD_LABELS[k] }))).map((f) => (
                    <option key={f.key} value={f.key}>{f.label}</option>
                  ))}
                </Select>
                {selected.field === "studentId" && (
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Value comes from the student record and cannot be edited here.
                  </p>
                )}
              </div>
            )}

            {selected.type === "field" && (
              <FieldLook
                el={selected}
                ctx={ctx}
                onUpdate={(patch) => update(selected.id, patch)}
              />
            )}

            {(selected.type === "text" || selected.type === "signature") && (
              <div>
                <Label>{selected.type === "signature" ? "Officer name" : "Text"}</Label>
                <Input
                  value={selected.text ?? ""}
                  placeholder={selected.type === "signature" ? "Principal / Exam Officer" : "Type here"}
                  onChange={(e) => update(selected.id, { text: e.target.value })}
                />
              </div>
            )}

            {selected.type !== "box" && selected.type !== "line" && selected.type !== "photo" &&
              selected.type !== "qr" && selected.type !== "logo" && selected.type !== "image" && (
              <>
                <div>
                  <Label>Font</Label>
                  <Select
                    value={selected.font ?? ""}
                    onChange={(e) =>
                      update(selected.id, { font: (e.target.value || undefined) as CardElement["font"] })
                    }
                  >
                    <option value="">Default</option>
                    <option value="sans">Clean (sans)</option>
                    <option value="serif">Classic (serif)</option>
                    <option value="script">Handwriting (script)</option>
                    <option value="display">Engraved capitals</option>
                  </Select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Num label="Size (pt)" step={0.2} value={selected.fontSize ?? 5}
                    onChange={(v) => update(selected.id, { fontSize: v })} />
                  <div>
                    <Label>Colour</Label>
                    <ColorField
                      value={selected.color ?? "#0f172a"}
                      accent={design.accent}
                      onChange={(v) => update(selected.id, { color: v })}
                    />
                  </div>
                </div>
                <div className="flex gap-1">
                  {([["left", AlignLeft], ["center", AlignCenter], ["right", AlignRight]] as const).map(
                    ([a, Icon]) => (
                      <IconBtn
                        key={a}
                        title={a}
                        active={(selected.align ?? "left") === a}
                        onClick={() => update(selected.id, { align: a })}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </IconBtn>
                    ),
                  )}
                  <IconBtn
                    title="Bold"
                    active={!!selected.bold}
                    onClick={() => update(selected.id, { bold: !selected.bold })}
                  >
                    <Bold className="h-3.5 w-3.5" />
                  </IconBtn>
                  <IconBtn
                    title="UPPERCASE"
                    active={!!selected.uppercase}
                    onClick={() => update(selected.id, { uppercase: !selected.uppercase })}
                  >
                    <span className="text-[10px] font-bold">AA</span>
                  </IconBtn>
                </div>
              </>
            )}

            {(selected.type === "image" || selected.type === "logo") && (
              <ImageControls
                el={selected}
                cardWidth={design.width}
                cardHeight={design.height}
                onUpdate={(patch) => update(selected.id, patch)}
              />
            )}

            {selected.type === "photo" && (
              <PhotoControls el={selected} onUpdate={(patch) => update(selected.id, patch)} />
            )}

            {selected.type === "watermark" && (
              <div className="space-y-2">
                <p className="text-[11px] text-muted-foreground">
                  {selected.src
                    ? "Using your uploaded image."
                    : "Using the school logo. Upload an image to use something else."}
                </p>
                <div className="flex gap-1.5">
                  <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-xs hover:bg-secondary">
                    <Upload className="h-3.5 w-3.5" /> Upload
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (!file) return;
                        try {
                          const src = await downscaleImage(file);
                          update(selected.id, { src });
                        } catch {
                          /* an unreadable file simply leaves the logo in place */
                        }
                      }}
                    />
                  </label>
                  {selected.src && (
                    <MiniBtn onClick={() => update(selected.id, { src: undefined })}>
                      Use school logo
                    </MiniBtn>
                  )}
                </div>
                <div>
                  <Label>Opacity</Label>
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={0.02}
                      max={1}
                      step={0.01}
                      value={selected.opacity ?? 0.08}
                      onChange={(e) => update(selected.id, { opacity: Number(e.target.value) })}
                      className="h-2 w-full cursor-pointer accent-primary"
                    />
                    <span className="w-10 text-end text-xs tabular-nums text-muted-foreground">
                      {Math.round((selected.opacity ?? 0.08) * 100)}%
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <MiniBtn
                    onClick={() =>
                      update(selected.id, {
                        w: snap(design.width * 0.7),
                        h: snap(design.width * 0.7),
                        x: snap(design.width * 0.15),
                        y: snap((design.height - design.width * 0.7) / 2),
                      })
                    }
                  >
                    Centre &amp; fit
                  </MiniBtn>
                  <MiniBtn
                    onClick={() =>
                      update(selected.id, {
                        x: 0, y: 0, w: design.width, h: design.height,
                      })
                    }
                  >
                    Full bleed
                  </MiniBtn>
                </div>
              </div>
            )}

            {(selected.type === "box" || selected.type === "line") && (
              <div>
                <Label>{selected.type === "line" ? "Line colour" : "Fill"}</Label>
                <ColorField
                  value={(selected.type === "line" ? selected.borderColor : selected.bg) ?? "#e2e8f0"}
                  accent={design.accent}
                  onChange={(v) =>
                    update(selected.id, selected.type === "line" ? { borderColor: v } : { bg: v })
                  }
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <Num label="X (mm)" value={round1(selected.x)} onChange={(v) => update(selected.id, { x: v })} />
              <Num label="Y (mm)" value={round1(selected.y)} onChange={(v) => update(selected.id, { y: v })} />
              <Num label="W (mm)" value={round1(selected.w)} onChange={(v) => update(selected.id, { w: v })} />
              <Num label="H (mm)" value={round1(selected.h)} onChange={(v) => update(selected.id, { h: v })} />
            </div>

            <div className="flex flex-wrap gap-1.5 pt-1">
              <MiniBtn onClick={() => update(selected.id, { x: snap((design.width - selected.w) / 2) })}>
                Centre across
              </MiniBtn>
              <MiniBtn onClick={() => update(selected.id, { x: 3 })}>Snap left</MiniBtn>
              <MiniBtn onClick={() => update(selected.id, { x: snap(design.width - selected.w - 3) })}>
                Snap right
              </MiniBtn>
              <MiniBtn onClick={() => update(selected.id, { w: snap(design.width - selected.x * 2) })}>
                Fit width
              </MiniBtn>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Shrink an uploaded image before it becomes part of the design.
 *
 * Designs are stored as JSON in the database, so a full-resolution photo pasted
 * in as a data URL would bloat every read of that row. 512px is plenty for a
 * watermark printed at a few centimetres.
 */
async function downscaleImage(file: File, maxPx = 512): Promise<string> {
  const dataUrl = await new Promise<string>((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result));
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = dataUrl;
  });
  const scale = Math.min(1, maxPx / Math.max(img.width, img.height));
  if (scale === 1 && dataUrl.length < 200_000) return dataUrl;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return dataUrl;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  // PNG keeps transparency, which most school logos rely on.
  return canvas.toDataURL("image/png");
}

/**
 * How a field's value is written: "Grade 8", "8", "(8)" or "Grade: (8)". Each
 * choice is shown as it will print; the two boxes below take anything else.
 */
function FieldLook({
  el,
  ctx,
  onUpdate,
}: {
  el: CardElement;
  ctx: CardContext;
  onUpdate: (patch: Partial<CardElement>) => void;
}) {
  type Look = Pick<CardElement, "short" | "before" | "after">;
  const brackets: Look = { before: "(", after: ")" };
  const looks: Look[] =
    el.field === "className"
      ? [
          {},
          { short: true },
          { short: true, ...brackets },
          brackets,
          { short: true, before: "Grade: ", after: "" },
          { short: true, before: "Grade: (", after: ")" },
        ]
      : el.field === "section"
        ? [{}, brackets, { before: "Section: ", after: "" }, { before: "Section: (", after: ")" }]
        : [{}, brackets];
  const same = (l: Look) =>
    !!l.short === !!el.short &&
    (l.before ?? "") === (el.before ?? "") &&
    (l.after ?? "") === (el.after ?? "");

  return (
    <div className="space-y-2">
      <div>
        <Label>Look</Label>
        <div className="flex flex-wrap gap-1.5">
          {looks.map((l) => (
            <button
              key={`${l.short ? 1 : 0}|${l.before ?? ""}|${l.after ?? ""}`}
              type="button"
              aria-pressed={same(l)}
              onClick={() => onUpdate({ short: l.short, before: l.before, after: l.after })}
              className={cn(
                "max-w-full truncate rounded border bg-background px-2 py-1 text-xs hover:bg-secondary",
                same(l) && "border-primary bg-primary/10 font-medium text-primary",
              )}
            >
              {fieldText({ ...el, short: undefined, before: undefined, after: undefined, ...l }, ctx) || "—"}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label>Text before</Label>
          <Input
            value={el.before ?? ""}
            maxLength={40}
            placeholder="Grade: ("
            onChange={(e) => onUpdate({ before: e.target.value })}
          />
        </div>
        <div>
          <Label>Text after</Label>
          <Input
            value={el.after ?? ""}
            maxLength={40}
            placeholder=")"
            onChange={(e) => onUpdate({ after: e.target.value })}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * Upload, size and fit for a picture on the card — a letterhead banner, a
 * crest, or a logo other than the school's own. A banner is wide, so it is
 * kept sharper than a watermark (1400px) and resized by its own proportions.
 */
function ImageControls({
  el, cardWidth, cardHeight, onUpdate,
}: {
  el: CardElement;
  cardWidth: number;
  cardHeight: number;
  onUpdate: (patch: Partial<CardElement>) => void;
}) {
  const isLogo = el.type === "logo";
  const sizePct = Math.round((el.w / cardWidth) * 100);

  function setWidth(w: number) {
    const width = Math.max(2, Math.min(cardWidth, w));
    onUpdate(
      el.ratio
        ? { w: width, h: Math.round((width / el.ratio) * 10) / 10 }
        : { w: width },
    );
  }

  return (
    <div className="space-y-2">
      <p className="text-[11px] text-muted-foreground">
        {el.src
          ? "Using your uploaded image."
          : isLogo
            ? "Using the school logo. Upload an image to use a different one."
            : "Upload a picture — a letterhead banner, crest or seal."}
      </p>
      <div className="flex flex-wrap gap-1.5">
        <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-xs hover:bg-secondary">
          <Upload className="h-3.5 w-3.5" /> {el.src ? "Replace" : "Upload"}
          <input
            type="file"
            accept="image/*"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              try {
                const { src, ratio } = await loadPicture(file, 1400);
                // Keep the current width and give the box the picture's own
                // shape, so nothing is squashed on arrival.
                const w = Math.min(el.w, cardWidth);
                onUpdate({ src, ratio, w, h: Math.round((w / ratio) * 10) / 10 });
              } catch {
                /* an unreadable file leaves the card as it was */
              }
            }}
          />
        </label>
        {el.src && isLogo && (
          <MiniBtn onClick={() => onUpdate({ src: undefined, ratio: undefined })}>
            Use school logo
          </MiniBtn>
        )}
      </div>

      <div>
        <Label>Size — {sizePct}% of card width</Label>
        <input
          type="range"
          min={5}
          max={100}
          step={1}
          value={Math.min(100, Math.max(5, sizePct))}
          onChange={(e) => setWidth((Number(e.target.value) / 100) * cardWidth)}
          className="h-2 w-full cursor-pointer accent-primary"
        />
      </div>

      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={!!el.ratio}
          onChange={(e) =>
            onUpdate({ ratio: e.target.checked ? Math.max(0.01, el.w / Math.max(el.h, 0.1)) : undefined })
          }
        />
        Keep proportions when resizing
      </label>

      <div>
        <Label>Fit</Label>
        <Select
          value={el.fit ?? "contain"}
          onChange={(e) => onUpdate({ fit: e.target.value as CardElement["fit"] })}
        >
          <option value="contain">Show whole picture</option>
          <option value="cover">Fill box (trim edges)</option>
          <option value="fill">Stretch to box</option>
        </Select>
      </div>

      <div className="flex flex-wrap gap-1.5">
        <MiniBtn
          onClick={() => {
            const h = el.ratio ? Math.round((cardWidth / el.ratio) * 10) / 10 : el.h;
            onUpdate({ x: 0, y: 0, w: cardWidth, h: Math.min(h, cardHeight) });
          }}
        >
          Full width at top
        </MiniBtn>
        <MiniBtn onClick={() => onUpdate({ x: Math.max(0, (cardWidth - el.w) / 2) })}>
          Centre across
        </MiniBtn>
      </div>
    </div>
  );
}

/**
 * How the student's photo sits in its box. Schools' photos come in every
 * shape, so a fixed "trim to fill" cut heads or shoulders off; here the photo
 * can be shown whole, trimmed, or zoomed, and slid until the face is framed.
 */
function PhotoControls({
  el,
  onUpdate,
}: {
  el: CardElement;
  onUpdate: (patch: Partial<CardElement>) => void;
}) {
  const fit = el.fit ?? "cover";
  const posX = el.posX ?? 50;
  const posY = el.posY ?? 50;
  const zoom = el.zoom ?? 1;
  const slider = (
    label: string,
    value: number,
    min: number,
    max: number,
    step: number,
    onChange: (v: number) => void,
  ) => (
    <div>
      <Label>{label}</Label>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-2 w-full cursor-pointer accent-primary"
      />
    </div>
  );
  return (
    <div className="space-y-3 rounded-lg border bg-secondary/30 p-2.5">
      <div>
        <Label>Photo fit</Label>
        <Select
          value={fit}
          onChange={(e) => onUpdate({ fit: e.target.value as CardElement["fit"] })}
        >
          <option value="cover">Fill the box (trim edges)</option>
          <option value="contain">Show the whole photo</option>
          <option value="fill">Stretch to the box</option>
        </Select>
      </div>
      {slider(`Zoom — ${Math.round(zoom * 100)}%`, zoom, 1, 4, 0.05, (v) =>
        onUpdate({ zoom: v === 1 ? undefined : v }),
      )}
      {slider(`Move up / down — ${Math.round(posY)}%`, posY, 0, 100, 1, (v) => onUpdate({ posY: v }))}
      {slider(`Move left / right — ${Math.round(posX)}%`, posX, 0, 100, 1, (v) => onUpdate({ posX: v }))}
      <div className="flex flex-wrap gap-1.5">
        <MiniBtn onClick={() => onUpdate({ fit: "contain", zoom: undefined, posX: 50, posY: 50 })}>
          Whole photo
        </MiniBtn>
        <MiniBtn onClick={() => onUpdate({ fit: "cover", posY: 15 })}>Keep the head in</MiniBtn>
        <MiniBtn onClick={() => onUpdate({ fit: "cover", zoom: undefined, posX: 50, posY: 50 })}>
          Reset
        </MiniBtn>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Applies to every card printed with this design.
      </p>
    </div>
  );
}

/** Read an uploaded picture, shrink it to `maxPx` on its long side, and note its shape. */
async function loadPicture(file: File, maxPx: number): Promise<{ src: string; ratio: number }> {
  const dataUrl = await new Promise<string>((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result));
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = dataUrl;
  });
  const ratio = img.width / Math.max(1, img.height);
  const scale = Math.min(1, maxPx / Math.max(img.width, img.height));
  if (scale === 1 && dataUrl.length < 600_000) return { src: dataUrl, ratio };
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return { src: dataUrl, ratio };
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  // PNG keeps a transparent logo transparent; a photo-like banner that comes
  // out too heavy as PNG is stored as a high-quality JPEG instead.
  let src = canvas.toDataURL("image/png");
  if (src.length > 900_000) src = canvas.toDataURL("image/jpeg", 0.9);
  return { src, ratio };
}

// ── Small controls ────────────────────────────────────────────────────────

function ToolBtn({
  icon: Icon, label, onClick,
}: { icon: typeof Type; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium hover:border-primary/50 hover:bg-primary/5"
    >
      <Icon className="h-3.5 w-3.5" /> {label}
    </button>
  );
}

function IconBtn({
  children, onClick, title, active, danger,
}: {
  children: React.ReactNode; onClick: () => void; title: string;
  active?: boolean; danger?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cn(
        "inline-flex h-6 w-6 items-center justify-center rounded border transition",
        active && "border-primary bg-primary/10 text-primary",
        danger && "hover:border-rose-400 hover:bg-rose-500/10 hover:text-rose-600",
        !active && !danger && "hover:bg-secondary",
      )}
    >
      {children}
    </button>
  );
}

function MiniBtn({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded border px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-secondary"
    >
      {children}
    </button>
  );
}

function Num({
  label, value, onChange, step = 0.5,
}: { label: string; value: number; onChange: (v: number) => void; step?: number }) {
  return (
    <div>
      <Label>{label}</Label>
      <Input
        type="number"
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value) || 0)}
      />
    </div>
  );
}

/** Colour picker that also offers the two brand tokens. */
function ColorField({
  value, accent, onChange,
}: { value: string; accent: string; onChange: (v: string) => void }) {
  const isToken = value === "accent" || value === "accentDark";
  return (
    <div className="flex items-center gap-1">
      <input
        type="color"
        value={isToken ? accent : value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 w-10 cursor-pointer rounded border bg-background p-0.5"
      />
      <Select value={isToken ? value : "custom"} onChange={(e) => {
        const v = e.target.value;
        if (v !== "custom") onChange(v);
      }}>
        <option value="custom">Custom</option>
        <option value="accent">Brand</option>
        <option value="accentDark">Brand dark</option>
      </Select>
    </div>
  );
}
