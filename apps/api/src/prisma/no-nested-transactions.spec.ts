import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as ts from "typescript";

/**
 * No service may call a method that opens a tenant transaction from inside a
 * tenant transaction of its own.
 *
 * Such a request holds one database connection while it waits for a second.
 * One user never notices; a morning's worth of teachers saving marks at once
 * can take every connection there is and leave them all waiting on each other
 * until they time out. Eight places did it when this test was written.
 *
 * To fix a failure: read what you need before the transaction, or give the
 * other method the open `tx`.
 */
const SRC = join(__dirname, "..");

const OPENERS = new Set(["forTenant", "$transaction"]);

function serviceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return serviceFiles(path);
    return e.name.endsWith(".service.ts") ? [path] : [];
  });
}

const opensTransaction = (n: ts.Node): n is ts.CallExpression =>
  ts.isCallExpression(n) &&
  ts.isPropertyAccessExpression(n.expression) &&
  OPENERS.has(n.expression.name.text);

const isMethod = (m: ts.ClassElement): m is ts.MethodDeclaration => ts.isMethodDeclaration(m);

describe("tenant transactions", () => {
  it("are never opened inside one another", () => {
    const classes = serviceFiles(SRC).flatMap((file) => {
      const source = ts.createSourceFile(
        file, readFileSync(file, "utf8"), ts.ScriptTarget.ES2022, true,
      );
      return source.statements.filter(ts.isClassDeclaration).map((node) => ({ file, source, node }));
    });
    expect(classes.length).toBeGreaterThan(30);

    const openers = new Map<string, Set<string>>();
    for (const { node } of classes) {
      const names = new Set<string>();
      for (const m of node.members.filter(isMethod)) {
        const visit = (n: ts.Node): void => {
          if (opensTransaction(n)) names.add(m.name.getText());
          else ts.forEachChild(n, visit);
        };
        visit(m);
      }
      openers.set(node.name!.text, names);
    }

    const nested: string[] = [];
    for (const { file, source, node } of classes) {
      const injected = new Map<string, string | undefined>();
      for (const m of node.members)
        if (ts.isConstructorDeclaration(m))
          for (const p of m.parameters) injected.set(p.name.getText(), p.type?.getText());

      for (const m of node.members.filter(isMethod)) {
        const visit = (n: ts.Node, inside: boolean): void => {
          if (inside && ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
            const on = n.expression.expression.getText();
            const method = n.expression.name.text;
            const owner =
              on === "this" ? node.name!.text
              : on.startsWith("this.") ? injected.get(on.slice(5))
              : undefined;
            const givenTx = n.arguments.some((a) => a.getText() === "tx");
            if (owner && !givenTx && openers.get(owner)?.has(method)) {
              const line = source.getLineAndCharacterOfPosition(n.getStart()).line + 1;
              nested.push(`${file.slice(SRC.length + 1)}:${line} ${m.name.getText()} calls ${owner}.${method}`);
            }
          }
          if (opensTransaction(n)) n.arguments.forEach((a) => visit(a, true));
          else ts.forEachChild(n, (x) => visit(x, inside));
        };
        visit(m, false);
      }
    }
    expect(nested).toEqual([]);
  });
});
