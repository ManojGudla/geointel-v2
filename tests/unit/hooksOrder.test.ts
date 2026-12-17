import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

/**
 * React's rule: every hook in the same order on every render. Found 17
 * December 2026: the area report (the location PDF) called a hook after
 * "if (!isOpen) return null", so closing it, or picking a place with it
 * open, made React throw and the report crashed. Nothing checked for it.
 *
 * This reads every component and hook in src/ and fails on a hook that is
 * called after an early return, or inside an if, a loop or a switch. (The
 * project has no ESLint; this is the rule that matters most, with the
 * compiler it already has.)
 */
const ROOT = join(__dirname, "../../src");

function filesIn(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return filesIn(path);
    return /\.(tsx?|jsx?)$/.test(name) && !/\.d\.ts$/.test(name) ? [path] : [];
  });
}

const isHookName = (name: string) => /^use[A-Z0-9]/.test(name);

function calleeName(call: ts.CallExpression): string | null {
  const e = call.expression;
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return null;
}

const isFunction = (n: ts.Node) => ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n);

/** Hook calls in a node, not counting ones inside functions defined in it. */
function hookCalls(node: ts.Node): ts.CallExpression[] {
  const found: ts.CallExpression[] = [];
  const visit = (n: ts.Node) => {
    if (n !== node && isFunction(n)) return;
    if (ts.isCallExpression(n)) {
      const name = calleeName(n);
      if (name && isHookName(name)) found.push(n);
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

/** True when a statement returns, not counting returns inside functions defined in it. */
function returnsSomewhere(node: ts.Node): boolean {
  let found = false;
  const visit = (n: ts.Node) => {
    if (found || (n !== node && isFunction(n))) return;
    if (ts.isReturnStatement(n)) found = true;
    else ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

function nameOf(fn: ts.Node): string | null {
  if ((ts.isFunctionDeclaration(fn) || ts.isFunctionExpression(fn)) && fn.name) return fn.name.text;
  const parent = fn.parent;
  if (parent && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  // memo(function X() {}), forwardRef((props) => …) assigned to a const
  if (parent && ts.isCallExpression(parent) && parent.parent && ts.isVariableDeclaration(parent.parent) && ts.isIdentifier(parent.parent.name)) return parent.parent.name.text;
  return null;
}

function problemsIn(file: string, text = readFileSync(file, "utf8")): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const problems: string[] = [];
  const where = (n: ts.Node) => `${relative(ROOT, file)}:${source.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;

  const check = (fn: ts.FunctionLikeDeclaration) => {
    const name = nameOf(fn);
    if (!name || !(/^[A-Z]/.test(name) || isHookName(name))) return;
    if (!fn.body || !ts.isBlock(fn.body)) return;
    let returned = false;
    for (const statement of fn.body.statements) {
      const calls = hookCalls(statement);
      if (returned) for (const call of calls) problems.push(`${where(call)} ${name}: ${calleeName(call)} is called after an early return`);
      else if (ts.isIfStatement(statement) || ts.isIterationStatement(statement, false) || ts.isSwitchStatement(statement) || ts.isTryStatement(statement)) {
        // A hook in the condition of an if runs every time; one in its branches does not.
        const inside = ts.isIfStatement(statement) ? [...hookCalls(statement.thenStatement), ...(statement.elseStatement ? hookCalls(statement.elseStatement) : [])] : calls;
        for (const call of inside) problems.push(`${where(call)} ${name}: ${calleeName(call)} is called conditionally`);
      }
      if (ts.isReturnStatement(statement) || ((ts.isIfStatement(statement) || ts.isSwitchStatement(statement) || ts.isTryStatement(statement)) && returnsSomewhere(statement))) returned = true;
    }
  };

  const visit = (n: ts.Node) => {
    if (ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n)) check(n);
    ts.forEachChild(n, visit);
  };
  visit(source);
  return problems;
}

describe("React hooks are called in the same order on every render", () => {
  it("finds no hook after an early return, or inside an if, a loop or a switch, anywhere in src/", () => {
    const problems = filesIn(ROOT).flatMap((file) => problemsIn(file));
    expect(problems).toEqual([]);
  });

  it("catches the report's old mistake, and leaves a function inside a component alone", () => {
    const sample = `
      export function Report({ open }: { open: boolean }) {
        const a = useA();
        if (!open) return null;
        const b = useB();
        return <div>{a}{b}</div>;
      }
      export function Fine({ open }: { open: boolean }) {
        const a = useA();
        const onClick = () => { if (open) return; useNotAHookHere(); };
        if (!open) return null;
        return <div onClick={onClick}>{a}</div>;
      }
      export function Looped({ ids }: { ids: string[] }) {
        for (const id of ids) useC(id);
        return null;
      }`;
    expect(problemsIn(join(ROOT, "Sample.tsx"), sample)).toEqual([
      "Sample.tsx:5 Report: useB is called after an early return",
      "Sample.tsx:15 Looped: useC is called conditionally",
    ]);
  });
});
