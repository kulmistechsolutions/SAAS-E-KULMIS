"use client";


import { useT } from "@/lib/i18n/provider";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface Props {
  dirty: boolean;
  saving?: boolean;
  onSave: () => void;
  onCancel: () => void;
  onResetDefault: () => void;
}

export function SettingsSaveBar({
  dirty,
  saving,
  onSave,
  onCancel,
  onResetDefault,
}: Props) {
  const t = useT();
  return (
    <div
      className={cn(
        "sticky bottom-0 z-20 -mx-4 mt-8 border-t bg-card/95 px-4 py-3 backdrop-blur lg:-mx-6 lg:px-6",
        !dirty && "opacity-90",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        <p className={cn("text-sm text-muted-foreground", !dirty && "max-sm:hidden")}>
          {dirty ? "You have unsaved changes." : "All changes saved."}
        </p>
        <div className="flex gap-2 max-sm:w-full">
          <Button
            className="h-9 max-sm:px-3 max-sm:text-xs"
            variant="outline"
            onClick={onResetDefault}
            disabled={saving}
          >
            {t("settingsSettingsSaveBar.resetToDefault")}
          </Button>
          <Button className="h-9 max-sm:px-3 max-sm:text-xs" variant="outline" onClick={onCancel} disabled={!dirty || saving}>
            {t("settingsSettingsSaveBar.cancel")}
          </Button>
          <Button className="h-9 max-sm:flex-1 max-sm:px-3" onClick={onSave} disabled={!dirty || saving}>
            {saving ? "Saving…" : "Save Changes"}
          </Button>
        </div>
      </div>
    </div>
  );
}
