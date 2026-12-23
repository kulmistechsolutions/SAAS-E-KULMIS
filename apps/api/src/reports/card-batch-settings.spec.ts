import { cardBatchSettingsSchema } from "./card-designs.service";

/** A generated set is turned back into markup when reopened, so what is kept is checked. */
const settings = {
  design: {
    accent: "#1d4ed8", width: 86, height: 54,
    elements: [{ id: "a", type: "field", field: "motherName", x: 1, y: 1, w: 20, h: 4 }],
    border: { show: true, color: "accentDark", width: 0.7, radius: 1.6 },
  },
  layout: {
    cardsPerPage: 8, orientation: "LANDSCAPE", sizeId: "STANDARD",
    customWidth: 86, customHeight: 54, gap: 6, margin: 10, showCutLines: true,
  },
  accent: "#1d4ed8",
  labels: { cardTitle: "Examination Card", idLabel: "Exam ID", footerText: "" },
  issueDate: "12/23/2026",
  exam: { examName: "Mid term", examDate: "2026-12-19", examSession: "", examOffice: "Exam Office" },
  custom: { line1: "", line2: "" },
  clearanceStatus: "Cleared",
  clearance: { cm1: { status: "Pending", detail: "Fees 20" } },
};

describe("the settings kept with a generated set of cards", () => {
  it("come back exactly as they were sent", () => {
    expect(cardBatchSettingsSchema.parse(settings)).toEqual(settings);
  });

  it("refuse markup in a colour", () => {
    const bad = { ...settings, accent: '"><script>' };
    expect(cardBatchSettingsSchema.safeParse(bad).success).toBe(false);
  });
});
