"use client";

import { useEffect, useState } from "react";
import { Clock, Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  WEEK,
  apiGroupStaff,
  apiSaveGroup,
  type GroupDetail,
  type GroupPerson,
  type GroupSummary,
} from "@/lib/attendance/special-groups";
import { useT } from "@/lib/i18n/provider";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

interface TimeDraft {
  key: number;
  id?: string;
  name: string;
  days: number[];
  startTime: string;
  endTime: string;
}

let nextKey = 1;
const blankTime = (name: string): TimeDraft => ({
  key: nextKey++,
  name,
  days: [6, 0, 1, 2, 3],
  startTime: "",
  endTime: "",
});

/** A group's name, its times and its people. Students are added on its page. */
export function SpecialGroupForm({
  group,
  onClose,
  onSaved,
}: {
  /** Null makes a new one. */
  group: GroupSummary | GroupDetail | null;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const t = useT();
  const [name, setName] = useState(group?.name ?? "");
  const [description, setDescription] = useState(group?.description ?? "");
  const [open, setOpen] = useState(group?.status !== "INACTIVE");
  const [times, setTimes] = useState<TimeDraft[]>(() => {
    const now = (group?.sessions ?? [])
      .filter((s) => s.status === "ACTIVE")
      .map((s) => ({
        key: nextKey++,
        id: s.id,
        name: s.name,
        days: s.days,
        startTime: s.startTime ?? "",
        endTime: s.endTime ?? "",
      }));
    return now.length ? now : [blankTime(`${t("specialGroups.time")} 1`)];
  });
  const [people, setPeople] = useState<Set<string>>(new Set(group?.staff.map((s) => s.id)));
  const [staff, setStaff] = useState<(GroupPerson & { username?: string })[] | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    const chosen = group?.staff ?? [];
    apiGroupStaff()
      .then((all) => {
        if (!live) return;
        const known = new Set(all.map((s) => s.id));
        // Somebody chosen earlier stays in view even if they lost the permission.
        setStaff([...chosen.filter((c) => !known.has(c.id)), ...all]);
      })
      .catch(() => live && setStaff(chosen));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const change = (key: number, patch: Partial<TimeDraft>) =>
    setTimes((all) => all.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  const ready =
    name.trim() !== "" &&
    times.every(
      (x) =>
        x.name.trim() !== "" &&
        x.days.length > 0 &&
        (!x.startTime || !x.endTime || x.startTime < x.endTime),
    );

  async function save() {
    setSaving(true);
    try {
      const { id } = await apiSaveGroup(group?.id ?? null, {
        name: name.trim(),
        description: description.trim() || null,
        status: open ? "ACTIVE" : "INACTIVE",
        sessions: times.map((x) => ({
          id: x.id,
          name: x.name.trim(),
          days: x.days,
          startTime: x.startTime || null,
          endTime: x.endTime || null,
        })),
        staffUserIds: [...people],
      });
      toast(t("specialGroups.saved"), "success");
      onSaved(id);
    } catch (e) {
      toast(e instanceof Error ? e.message : t("specialGroups.loadFailed"), "error");
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t(group ? "specialGroups.editGroup" : "specialGroups.newGroup")}
      className="max-w-2xl"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t("specialGroups.cancel")}
          </Button>
          <Button onClick={() => void save()} disabled={!ready || saving}>
            {saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
            {t(saving ? "specialGroups.saving" : "specialGroups.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-5 py-2">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="sg-name" className="mb-1.5 block">
              {t("specialGroups.name")}
            </Label>
            <Input
              id="sg-name"
              value={name}
              maxLength={120}
              placeholder={t("specialGroups.namePlaceholder")}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="sg-note" className="mb-1.5 block">
              {t("specialGroups.description")}
            </Label>
            <Input
              id="sg-note"
              value={description}
              maxLength={500}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
        </div>

        <section>
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Clock className="h-4 w-4 text-primary" /> {t("specialGroups.times")}
          </h3>
          <p className="mb-2 mt-0.5 text-xs text-muted-foreground">{t("specialGroups.timesHelp")}</p>
          <div className="space-y-3">
            {times.map((x) => (
              <div key={x.key} className="rounded-xl border bg-secondary/20 p-3">
                <div className="flex flex-wrap items-end gap-3">
                  <div className="min-w-[140px] flex-1">
                    <Label className="mb-1 block text-xs">{t("specialGroups.timeName")}</Label>
                    <Input
                      value={x.name}
                      maxLength={60}
                      onChange={(e) => change(x.key, { name: e.target.value })}
                    />
                  </div>
                  <div className="w-28 max-sm:min-w-[8.25rem] max-sm:flex-1">
                    <Label className="mb-1 block text-xs">{t("specialGroups.start")}</Label>
                    <Input
                      type="time"
                      value={x.startTime}
                      onChange={(e) => change(x.key, { startTime: e.target.value })}
                    />
                  </div>
                  <div className="w-28 max-sm:min-w-[8.25rem] max-sm:flex-1">
                    <Label className="mb-1 block text-xs">{t("specialGroups.end")}</Label>
                    <Input
                      type="time"
                      value={x.endTime}
                      onChange={(e) => change(x.key, { endTime: e.target.value })}
                    />
                  </div>
                  {times.length > 1 && (
                    <Button
                      variant="ghost"
                      className="h-10 px-2 text-rose-600"
                      aria-label={t("specialGroups.removeTime")}
                      title={t("specialGroups.removeTime")}
                      onClick={() => setTimes((all) => all.filter((y) => y.key !== x.key))}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {WEEK.map((d) => {
                    const on = x.days.includes(d);
                    return (
                      <button
                        key={d}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          change(x.key, {
                            days: on ? x.days.filter((y) => y !== d) : [...x.days, d],
                          })
                        }
                        className={cn(
                          "rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
                          on
                            ? "border-primary bg-primary text-primary-foreground"
                            : "bg-background text-muted-foreground hover:bg-secondary",
                        )}
                      >
                        {t(`specialGroups.d${d}`)}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          {times.length < 12 && (
            <Button
              variant="outline"
              className="mt-3 h-9"
              onClick={() =>
                setTimes((all) => [...all, blankTime(`${t("specialGroups.time")} ${all.length + 1}`)])
              }
            >
              <Plus className="me-2 h-4 w-4" /> {t("specialGroups.addTime")}
            </Button>
          )}
        </section>

        <section>
          <h3 className="text-sm font-semibold">{t("specialGroups.people")}</h3>
          <p className="mb-2 mt-0.5 text-xs text-muted-foreground">{t("specialGroups.peopleHelp")}</p>
          <div className="max-h-52 overflow-y-auto rounded-xl border">
            {staff === null ? (
              <p className="p-4 text-sm text-muted-foreground">{t("specialGroups.loading")}</p>
            ) : (
              staff.map((s) => (
                <label
                  key={s.id}
                  className="flex cursor-pointer items-center gap-3 border-b px-3 py-2 text-sm last:border-0 hover:bg-secondary/40"
                >
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    checked={people.has(s.id)}
                    onChange={() =>
                      setPeople((was) => {
                        const next = new Set(was);
                        if (!next.delete(s.id)) next.add(s.id);
                        return next;
                      })
                    }
                  />
                  <span className="font-medium">{s.name}</span>
                  {s.username && s.username !== s.name && (
                    <span className="text-xs text-muted-foreground">{s.username}</span>
                  )}
                </label>
              ))
            )}
          </div>
        </section>

        {group && (
          <label className="flex cursor-pointer items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-primary"
              checked={open}
              onChange={(e) => setOpen(e.target.checked)}
            />
            <span>
              <span className="font-medium">{t("specialGroups.active")}</span>
              <span className="block text-xs text-muted-foreground">{t("specialGroups.closedHelp")}</span>
            </span>
          </label>
        )}
      </div>
    </Dialog>
  );
}
