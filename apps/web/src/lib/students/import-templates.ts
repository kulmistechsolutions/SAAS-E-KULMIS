import type { StudentFormTemplate } from "@/lib/settings/types";
import type { ImportRow } from "@/lib/students/store";
import { activeDivisionId, activeDivisions, classNamesForYear, divisionInUseOfClass } from "@/lib/academics/store";

/**
 * One Excel/CSV import layout per registration form template.
 *
 * Columns are matched by POSITION (see `csvToObjects`), so `columns` and
 * `headers` must stay index-for-index aligned. `headers` is also what the
 * uploaded file is checked against by name, so a school that reorders or
 * renames a column gets a clear error instead of silently shifted data.
 */
export interface ImportTemplate {
  headers: string[];
  /** Headers a file may leave out, because older templates did not have them. */
  optional?: string[];
  columns: (keyof ImportRow)[];
  /** Header row + two example rows, offered as the downloadable starter file. */
  sample: string;
  filename: string;
}

/**
 * The layout every school has always used. Mother Name was added last and is
 * optional, so a file saved before that column existed still imports.
 */
const STANDARD: ImportTemplate = {
  headers: [
    "Student Name",
    "Gender",
    "Parent Name",
    "Parent Phone",
    "Class",
    "Section",
    "Monthly Fee",
    "Village",
    "Mother Name",
  ],
  optional: ["Mother Name"],
  columns: [
    "fullName",
    "gender",
    "parentName",
    "parentPhone",
    "className",
    "section",
    "monthlyFee",
    "village",
    "motherName",
  ],
  sample: [
    "Student Name,Gender,Parent Name,Parent Phone,Class,Section,Monthly Fee,Village,Mother Name",
    "Amina Hassan,FEMALE,Mohamed Hassan,+252611000001,Grade 5,A,60,,Faadumo Cali",
    "Yusuf Ali,MALE,Fadumo Ali,+252611000002,Grade 3,B,50,,Xaawo Nuur",
  ].join("\n"),
  filename: "students-template.csv",
};

/**
 * The traditional admission-register layout. The first ten columns are the
 * school's own sheet, in their order — S/N included so the file can be filled
 * in exactly as the paper register reads (it is ignored on import; the system
 * still allocates the Student ID).
 *
 * Gender, Class, Section and Monthly Fee follow. They are not on the paper
 * register, but the ERP genuinely needs them: gender drives the student
 * reports, certificates and result cards, and class/section/fee are what the
 * registration itself is filed against. Defaulting them would write data the
 * school never supplied, so they are asked for rather than guessed.
 */
const TRADITIONAL: ImportTemplate = {
  headers: [
    "S/N",
    "Name",
    "Date of Birth",
    "Place of Birth",
    "Mobile",
    "District",
    "Village",
    "Mother Name",
    "Guardian Name",
    "Guardian Mobile",
    "Gender",
    "Class",
    "Section",
    "Monthly Fee",
  ],
  columns: [
    "serial",
    "fullName",
    "dob",
    "placeOfBirth",
    "phone",
    "district",
    "village",
    "motherName",
    "parentName",
    "parentPhone",
    "gender",
    "className",
    "section",
    "monthlyFee",
  ],
  sample: [
    "S/N,Name,Date of Birth,Place of Birth,Mobile,District,Village,Mother Name,Guardian Name,Guardian Mobile,Gender,Class,Section,Monthly Fee",
    "1,Amina Hassan,2015-04-02,Baidoa,,Berdaale,,Faadumo Cali,Mohamed Hassan,+252611000001,FEMALE,Grade 5,A,60",
    "2,Yusuf Ali,2016-09-18,Mogadishu,,Hodan,,Xaawo Nuur,Fadumo Ali,+252611000002,MALE,Grade 3,B,50",
  ].join("\n"),
  filename: "students-template-traditional.csv",
};

/** The import layout that matches a school's active registration form. */
export function importTemplateFor(
  template: StudentFormTemplate,
): ImportTemplate {
  return withDivision(template === "DETAILED" ? TRADITIONAL : STANDARD);
}

/**
 * A school that runs as several divisions gets one more column, last, so files
 * made before still import. A school without divisions never sees it. The two
 * example rows use its own divisions and classes.
 */
function withDivision(base: ImportTemplate): ImportTemplate {
  const divisions = activeDivisions();
  if (divisions.length === 0) return base;
  const current = divisions.find((d) => d.id === activeDivisionId());
  const examples = current ? [current, current] : [divisions[0]!, divisions[1] ?? divisions[0]!];
  const classAt = base.columns.indexOf("className");
  const sectionAt = base.columns.indexOf("section");
  const classes = classNamesForYear(undefined, { allDivisions: true });
  const [head, ...rows] = base.sample.split("\n");
  return {
    ...base,
    headers: [...base.headers, "Division"],
    optional: [...(base.optional ?? []), "Division"],
    columns: [...base.columns, "division"],
    sample: [
      `${head},Division`,
      ...rows.map((row, i) => {
        const cells = row.split(",");
        const d = examples[i % examples.length]!;
        const own = classes.filter((c) => divisionInUseOfClass(c) === d.id);
        const cls = own[i] ?? own[0];
        if (cls) {
          cells[classAt] = csvCell(cls);
          cells[sectionAt] = "";
        }
        return [...cells, csvCell(d.name)].join(",");
      }),
    ].join("\n"),
  };
}

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** Triggers a browser download of a template's starter file. */
export function downloadImportTemplate(template: StudentFormTemplate): void {
  const { sample, filename } = importTemplateFor(template);
  // The mark lets Excel read Arabic and accented division or class names.
  const blob = new Blob(["\uFEFF", sample], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
