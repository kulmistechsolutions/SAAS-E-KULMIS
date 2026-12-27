"use client";

import { useState, type ReactNode } from "react";
import { Dialog } from "@/components/ui/dialog";
import { useT } from "@/lib/i18n/provider";
import type { TranslationKey } from "@/lib/i18n/provider";
import type { GalleryGroup } from "@/lib/id-cards/gallery";
import { CARD_STYLES, type CardStyle } from "@/lib/id-cards/presets";
import { cn } from "@/lib/utils";

const GROUPS: { id: GalleryGroup; label: TranslationKey }[] = [
  { id: "STUDENT", label: "idCards.groupStudent" },
  { id: "ENTRY", label: "idCards.groupEntry" },
  { id: "MONTHLY", label: "idCards.groupMonthly" },
  { id: "MIDTERM", label: "idCards.groupMidTerm" },
  { id: "FINAL", label: "idCards.groupFinal" },
  { id: "QURAN", label: "idCards.groupQuran" },
  { id: "NATIONAL", label: "idCards.groupNational" },
  { id: "PRACTICAL", label: "idCards.groupPractical" },
  { id: "CLEARANCE", label: "idCards.groupClearance" },
  { id: "LIBRARY", label: "idCards.groupLibrary" },
];

/** Every template of every kind, grouped by what the card is for. */
export function TemplateGallery({
  open,
  onClose,
  current,
  onPick,
  thumbnail,
}: {
  open: boolean;
  onClose: () => void;
  current: string;
  onPick: (style: CardStyle) => void;
  thumbnail: (style: CardStyle) => ReactNode;
}) {
  const t = useT();
  const [only, setOnly] = useState<GalleryGroup | null>(null);
  const shown = GROUPS.filter((g) => !only || g.id === only);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("idCards.allTemplates")}
      description={t("idCards.allTemplatesHint")}
      className="sm:max-w-5xl"
    >
      <div className="mb-4 flex flex-wrap gap-2">
        {[{ id: null, label: "idCards.groupAll" as const }, ...GROUPS].map((g) => (
          <button
            key={g.id ?? "all"}
            type="button"
            aria-pressed={only === g.id}
            onClick={() => setOnly(g.id)}
            className={cn(
              "rounded-full border px-3 py-1 text-xs font-medium transition",
              only === g.id
                ? "border-primary bg-primary text-primary-foreground"
                : "hover:border-primary/40 hover:bg-secondary/50",
            )}
          >
            {t(g.label)}
          </button>
        ))}
      </div>
      <div className="space-y-6">
        {shown.map((g) => (
          <section key={g.id}>
            <h3 className="mb-2 text-sm font-semibold">{t(g.label)}</h3>
            <div className="grid grid-cols-2 items-start gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {CARD_STYLES.filter((s) => s.group === g.id).map((s) => (
                <TemplateTile key={s.id} style={s} active={s.id === current} onPick={onPick}>
                  {thumbnail(s)}
                </TemplateTile>
              ))}
            </div>
          </section>
        ))}
      </div>
    </Dialog>
  );
}

export function TemplateTile({
  style,
  active,
  onPick,
  children,
}: {
  style: CardStyle;
  active: boolean;
  onPick: (style: CardStyle) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={() => onPick(style)}
      className={cn(
        "rounded-xl border p-2 text-start transition",
        active ? "border-primary ring-2 ring-primary/30" : "hover:border-primary/40",
      )}
    >
      {children}
      <p className="mt-1.5 truncate text-xs font-medium">{style.name}</p>
    </button>
  );
}
