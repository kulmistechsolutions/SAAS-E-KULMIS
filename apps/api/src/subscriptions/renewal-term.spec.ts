import { termStartsFrom } from "./renewal-term";

const now = new Date("2026-12-13T08:00:00Z");
const later = new Date("2026-12-17T08:00:00Z");

describe("where a paid term starts", () => {
  it("keeps the days a school had left when it pays early", () => {
    expect(termStartsFrom(now, { planId: "a", status: "ACTIVE", endDate: later }, "a")).toEqual(later);
  });
  it("starts today when the last term is over, cancelled, or was never there", () => {
    const over = new Date("2026-12-01T00:00:00Z");
    expect(termStartsFrom(now, { planId: "a", status: "ACTIVE", endDate: over }, "a")).toEqual(now);
    expect(termStartsFrom(now, { planId: "a", status: "CANCELLED", endDate: later }, "a")).toEqual(now);
    expect(termStartsFrom(now, null, "a")).toEqual(now);
  });
  it("starts a different plan at once", () => {
    expect(termStartsFrom(now, { planId: "a", status: "ACTIVE", endDate: later }, "b")).toEqual(now);
  });
});
