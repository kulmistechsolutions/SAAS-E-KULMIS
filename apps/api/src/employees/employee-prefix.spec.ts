import { updateSettingsSchema } from "@ekulmis/shared";
import { EmployeesService } from "./employees.service";

/** Staff IDs were EMP0001 in every school; one asked for letters of its own. */
const make = (employeePrefix: string, last: number) => {
  let value = last;
  const tx = {
    school: { findUnique: async () => ({ employeePrefix }) },
    counter: { upsert: async () => ({ value: (value += 1) }) },
    employee: { create: async ({ data }: { data: { code: string } }) => data },
  };
  const prisma = { forTenant: (_: string, fn: (t: typeof tx) => unknown) => fn(tx) };
  return new EmployeesService(prisma as never);
};
const person = { fullName: "Cali", position: "Guard" } as never;

describe("a staff member's ID", () => {
  it("starts with the school's own letters", async () => {
    expect((await make("DFE", 0).create("s", person)).code).toBe("DFE0001");
  });
  it("stays EMP where nothing was chosen, and carries the count on", async () => {
    expect((await make("EMP", 7).create("s", person)).code).toBe("EMP0008");
  });
  it("can be changed from Settings, but not emptied", () => {
    expect(updateSettingsSchema.parse({ employeePrefix: "DFE" })).toEqual({ employeePrefix: "DFE" });
    expect(updateSettingsSchema.safeParse({ employeePrefix: "" }).success).toBe(false);
  });
});
