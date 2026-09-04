#!/usr/bin/env node

import { readdir, readFile } from "node:fs/promises";
import { extname, relative, resolve } from "node:path";
import ts from "typescript";
import { fileURLToPath, pathToFileURL } from "node:url";

const PROJECT_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const UI_ROOT_NAMES = Object.freeze(["app", "staff", "shared"]);
const USER_COPY_ATTRIBUTES = new Set(["aria-label", "placeholder", "title"]);
const USER_COPY_PROPERTY_NAMES = new Set([
  "actionLabel",
  "ariaLabel",
  "description",
  "emptyText",
  "errorText",
  "eyebrow",
  "hint",
  "label",
  "lead",
  "message",
  "note",
  "placeholder",
  "summary",
  "text",
  "title",
]);
const BRAND_LITERALS = new Set(["AZYLGO", "AzylGo"]);
const MACHINE_LITERAL = /^(?:DOC|V|R[123]|v\d+(?:\.\d+)*|[A-Z]{2,8}-\d{3}|AG-R-(?:X{5}-){4}X{5}|\{[A-Za-z0-9_]+\})$/;

function normalizedText(value) {
  return value.replace(/\s+/g, " ").trim();
}

function isUserCopy(value) {
  const normalized = normalizedText(value);
  if (!normalized || !/\p{L}/u.test(normalized)) return false;
  if (BRAND_LITERALS.has(normalized) || MACHINE_LITERAL.test(normalized)) return false;
  return true;
}

async function tsxFiles(directory, excludedRoots) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolute = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      if (!excludedRoots.has(absolute)) files.push(...await tsxFiles(absolute, excludedRoots));
    } else if (entry.isFile() && extname(entry.name) === ".tsx") {
      files.push(absolute);
    }
  }
  return files;
}

function literalValue(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  return undefined;
}

function renderedLiterals(expression) {
  const literals = [];
  function visitRendered(node) {
    const value = literalValue(node);
    if (value !== undefined) {
      literals.push([node, value]);
      return;
    }

    if (ts.isTemplateExpression(node)) {
      literals.push([node.head, node.head.text]);
      for (const span of node.templateSpans) {
        literals.push([span.literal, span.literal.text]);
      }
      return;
    }
    if (ts.isConditionalExpression(node)) {
      visitRendered(node.whenTrue);
      visitRendered(node.whenFalse);
      return;
    }
    if (ts.isBinaryExpression(node)) {
      if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
        visitRendered(node.right);
      } else if (
        node.operatorToken.kind === ts.SyntaxKind.BarBarToken
        || node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
        || node.operatorToken.kind === ts.SyntaxKind.PlusToken
      ) {
        visitRendered(node.left);
        visitRendered(node.right);
      } else if (node.operatorToken.kind === ts.SyntaxKind.CommaToken) {
        visitRendered(node.right);
      }
      return;
    }
    if (
      ts.isParenthesizedExpression(node)
      || ts.isAsExpression(node)
      || ts.isSatisfiesExpression(node)
      || ts.isNonNullExpression(node)
    ) {
      visitRendered(node.expression);
      return;
    }
    if (ts.isArrayLiteralExpression(node)) {
      for (const element of node.elements) visitRendered(element);
    }
  }
  visitRendered(expression);
  return literals;
}

function attributeLiterals(initializer) {
  if (!initializer) return [];
  if (ts.isStringLiteral(initializer)) return [[initializer, initializer.text]];
  if (!ts.isJsxExpression(initializer) || !initializer.expression) return [];
  return renderedLiterals(initializer.expression);
}

function callName(expression) {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return null;
}

function copyDataName(name) {
  if (/(?:Id|Href|Url|Path|Class|Kind|State|Status|Type|Tab|Mode|Value|Locale|Action|Endpoint|Code)$/i.test(name)) {
    return false;
  }
  return /(?:copy|text|label|title|message|hint|description|lead|error|notice|feedback|announcement|toast|alert)/i.test(name);
}

function collectRenderedIdentifiers(node, result) {
  if (ts.isIdentifier(node)) {
    result.add(node.text);
    return;
  }
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) return;
  if (
    ts.isConditionalExpression(node)
    || ts.isBinaryExpression(node)
    || ts.isParenthesizedExpression(node)
    || ts.isAsExpression(node)
    || ts.isSatisfiesExpression(node)
    || ts.isNonNullExpression(node)
  ) {
    ts.forEachChild(node, (child) => collectRenderedIdentifiers(child, result));
  }
}

function isAriaHiddenIconText(node, value) {
  if (normalizedText(value) !== "i" || !ts.isJsxText(node) || !ts.isJsxElement(node.parent)) {
    return false;
  }
  const ariaHidden = node.parent.openingElement.attributes.properties.find((attribute) =>
    ts.isJsxAttribute(attribute) && attribute.name.getText() === "aria-hidden"
  );
  if (!ariaHidden?.initializer) return false;
  if (ts.isStringLiteral(ariaHidden.initializer)) return ariaHidden.initializer.text === "true";
  return ts.isJsxExpression(ariaHidden.initializer)
    && ariaHidden.initializer.expression?.kind === ts.SyntaxKind.TrueKeyword;
}

function location(source, node) {
  const point = source.getLineAndCharacterOfPosition(node.getStart(source));
  return `${point.line + 1}:${point.character + 1}`;
}

function scanSource(source, filename, projectRoot) {
  const errors = [];
  const renderedIdentifiers = new Set();

  function findRenderedIdentifiers(node) {
    if (ts.isJsxExpression(node) && node.expression) {
      collectRenderedIdentifiers(node.expression, renderedIdentifiers);
    }
    ts.forEachChild(node, findRenderedIdentifiers);
  }
  findRenderedIdentifiers(source);

  function reject(node, kind, value) {
    if (isAriaHiddenIconText(node, value)) return;
    if (!isUserCopy(value)) return;
    errors.push({
      file: relative(projectRoot, filename).replaceAll("\\", "/"),
      location: location(source, node),
      kind,
      value: normalizedText(value),
    });
  }

  function visit(node) {
    if (ts.isJsxText(node)) {
      reject(node, "jsx-text", node.getText(source));
    } else if (ts.isJsxExpression(node) && node.expression && !ts.isJsxAttribute(node.parent)) {
      for (const [literal, value] of renderedLiterals(node.expression)) {
        reject(literal, "jsx-expression", value);
      }
    } else if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(source);
      if (USER_COPY_ATTRIBUTES.has(name)) {
        for (const [literal, value] of attributeLiterals(node.initializer)) {
          reject(literal, name, value);
        }
      }
    } else if (ts.isPropertyAssignment(node)) {
      const name = node.name.getText(source).replace(/^['"]|['"]$/g, "");
      if (USER_COPY_PROPERTY_NAMES.has(name)) {
        const value = literalValue(node.initializer);
        if (value !== undefined) reject(node.initializer, `object.${name}`, value);
      }
    } else if (ts.isCallExpression(node)) {
      const name = callName(node.expression);
      if (
        name
        && (/^(?:set|show)(?:Error|Message|Notice|Feedback|Announcement|Toast|Alert|HelperText|StatusText)$/.test(name))
        && node.arguments[0]
      ) {
        for (const [literal, value] of renderedLiterals(node.arguments[0])) {
          reject(literal, `state-setter.${name}`, value);
        }
      }
    } else if (ts.isVariableDeclaration(node)) {
      if (
        ts.isIdentifier(node.name)
        && copyDataName(node.name.text)
        && renderedIdentifiers.has(node.name.text)
        && node.initializer
      ) {
        for (const [literal, value] of renderedLiterals(node.initializer)) {
          reject(literal, `rendered-variable.${node.name.text}`, value);
        }
      }
      if (
        ts.isArrayBindingPattern(node.name)
        && node.name.elements[0]
        && ts.isBindingElement(node.name.elements[0])
        && ts.isIdentifier(node.name.elements[0].name)
        && copyDataName(node.name.elements[0].name.text)
        && renderedIdentifiers.has(node.name.elements[0].name.text)
        && node.initializer
        && ts.isCallExpression(node.initializer)
        && callName(node.initializer.expression) === "useState"
        && node.initializer.arguments[0]
      ) {
        for (const [literal, value] of renderedLiterals(node.initializer.arguments[0])) {
          reject(literal, `state-initializer.${node.name.elements[0].name.text}`, value);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return errors;
}

export async function verifyUiCopy(projectRoot = PROJECT_ROOT) {
  const absoluteRoot = resolve(projectRoot);
  const excludedRoots = new Set([
    resolve(absoluteRoot, "app", "content"),
    resolve(absoluteRoot, "staff", "i18n"),
    resolve(absoluteRoot, "shared", "i18n"),
  ]);
  const errors = [];
  const filenames = (await Promise.all(
    UI_ROOT_NAMES.map((name) => tsxFiles(resolve(absoluteRoot, name), excludedRoots)),
  )).flat();
  for (const filename of filenames) {
    const sourceText = await readFile(filename, "utf8");
    const source = ts.createSourceFile(
      filename,
      sourceText,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    if (source.parseDiagnostics.length > 0) {
      const diagnostic = source.parseDiagnostics[0];
      const start = diagnostic.start ?? 0;
      const point = source.getLineAndCharacterOfPosition(start);
      const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
      throw new Error(
        `UI copy gate could not parse ${relative(absoluteRoot, filename).replaceAll("\\", "/")}:${point.line + 1}:${point.character + 1}: ${message}`,
      );
    }
    if (source.parseDiagnostics?.length) {
      const details = source.parseDiagnostics.map((diagnostic) => {
        const point = source.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
        return `${relative(absoluteRoot, filename).replaceAll("\\", "/")}:${point.line + 1}:${point.character + 1} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`;
      });
      throw new Error(`UI copy gate could not parse TSX and stopped closed:\n- ${details.join("\n- ")}`);
    }
    errors.push(...scanSource(source, filename, absoluteRoot));
  }
  if (errors.length > 0) {
    const details = errors.map((error) =>
      `${error.file}:${error.location} [${error.kind}] ${JSON.stringify(error.value)}`
    );
    throw new Error(
      `UI copy gate failed (${errors.length}). Move user-facing copy to a declared content/i18n catalog and render it through semantic keys:\n- ${details.join("\n- ")}`,
    );
  }
  return Object.freeze({ files: filenames.length, violations: 0 });
}

const invokedPath = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href
  : undefined;

if (import.meta.url === invokedPath) {
  try {
    console.log(`ui copy verified: ${JSON.stringify(await verifyUiCopy())}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
