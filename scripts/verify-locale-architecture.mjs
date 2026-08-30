import { readdirSync, readFileSync } from "node:fs";
import { dirname, extname, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const PRODUCT_LOCALES = Object.freeze([
  "pl", "en", "uk", "ru", "be", "fr", "ar", "fa-AF", "fa-IR", "ps", "ur", "so", "am",
]);
const PRODUCT_LOCALE_SET = new Set(PRODUCT_LOCALES);
const SCAN_ROOTS = Object.freeze(["app", "lib"]);
const EXCLUDED_FILES = new Set([
  "lib/azylgo-locale.ts",
  "lib/i18n-capabilities.ts",
  "lib/i18n.ts",
  "lib/v118-locale.ts",
]);
const LITERAL_LOCALE_CALLEES = new Set(["getMessages", "getLocale", "resolveLocale"]);
const LOCALE_COMPARISON_OPERATORS = new Set([
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);
const MACHINE_LEAF_NAMES = new Set([
  "className", "code", "contentType", "date", "dir", "direction", "endpoint", "href", "hrefLang",
  "htmlLang", "icon", "id", "key", "kind", "locale", "mark", "method", "mimeType", "path",
  "reviewedAt", "route", "shortLabel", "slug", "status", "timestamp", "tone", "type", "url", "value",
]);
const MACHINE_LITERAL_VALUES = new Set([
  "ltr", "rtl", "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS",
]);
const DEFAULT_PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function normalizePath(value) {
  return value.replaceAll("\\", "/");
}

function isSourceFilePath(value) {
  const extension = extname(value).toLowerCase();
  return extension === ".ts" || extension === ".tsx";
}

function isExcluded(relativePath) {
  const normalized = normalizePath(relativePath);
  return normalized.startsWith("app/content/") || EXCLUDED_FILES.has(normalized);
}

function collectSourceFiles(projectRoot) {
  const result = [];
  const visitDirectory = (absoluteDirectory) => {
    for (const entry of readdirSync(absoluteDirectory, { withFileTypes: true })) {
      const absolutePath = resolve(absoluteDirectory, entry.name);
      if (entry.isDirectory()) {
        visitDirectory(absolutePath);
      } else if (entry.isFile() && isSourceFilePath(entry.name)) {
        const relativePath = normalizePath(relative(projectRoot, absolutePath));
        if (!isExcluded(relativePath)) result.push({ absolutePath, relativePath });
      }
    }
  };

  for (const scanRoot of SCAN_ROOTS) visitDirectory(resolve(projectRoot, scanRoot));
  return result.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
}

function unwrapExpression(node) {
  let current = node;
  while (
    ts.isParenthesizedExpression(current)
    || ts.isAsExpression(current)
    || ts.isTypeAssertionExpression(current)
    || ts.isNonNullExpression(current)
    || (typeof ts.isSatisfiesExpression === "function" && ts.isSatisfiesExpression(current))
  ) {
    current = current.expression;
  }
  return current;
}

function staticString(node) {
  const value = unwrapExpression(node);
  if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) return value.text;
  return null;
}

function staticPropertyName(name) {
  if (!name) return null;
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  if (ts.isComputedPropertyName(name)) return staticString(name.expression);
  return null;
}

function calledName(expression) {
  const value = unwrapExpression(expression);
  if (ts.isIdentifier(value)) return value.text;
  if (ts.isPropertyAccessExpression(value)) return value.name.text;
  if (ts.isElementAccessExpression(value) && value.argumentExpression) {
    return staticString(value.argumentExpression);
  }
  return null;
}

function localeLikeName(expression) {
  const value = unwrapExpression(expression);
  let name = null;
  if (ts.isIdentifier(value)) name = value.text;
  else if (ts.isPropertyAccessExpression(value)) name = value.name.text;
  else if (ts.isElementAccessExpression(value) && value.argumentExpression) {
    name = staticString(value.argumentExpression);
  }
  if (!name) return null;
  return /(?:^|_)(?:locale|language|html_?lang)$/i.test(name)
    || /(?:Locale|Language|HtmlLang)$/.test(name)
    ? name
    : null;
}

function declarationName(node) {
  if (node.name && ts.isIdentifier(node.name)) return node.name.text;
  const parent = node.parent;
  if (parent && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  if (parent && ts.isPropertyAssignment(parent)) return staticPropertyName(parent.name);
  return null;
}

function isInsideLocaleResolver(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (
      ts.isFunctionDeclaration(current)
      || ts.isFunctionExpression(current)
      || ts.isArrowFunction(current)
      || ts.isMethodDeclaration(current)
    ) {
      const name = declarationName(current);
      if (
        name
        && (
          /^(?:is|match|parse|resolve|normalize|detect|select).*(?:locale|language)/i.test(name)
          || /(?:locale|language).*(?:resolver|resolution|matcher)$/i.test(name)
        )
      ) return true;
    }
  }
  return false;
}

function objectContextName(node) {
  const parent = node.parent;
  if (parent && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  if (parent && ts.isPropertyAssignment(parent)) return staticPropertyName(parent.name);
  return null;
}

function isMachineString(value, leafName, containerName) {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (leafName && MACHINE_LEAF_NAMES.has(leafName)) return true;
  if (containerName && /(?:route|path|href|url|slug|code|endpoint|method)/i.test(containerName)) return true;
  if (PRODUCT_LOCALE_SET.has(trimmed) || MACHINE_LITERAL_VALUES.has(trimmed)) return true;
  if (/^(?:https?:\/\/|mailto:|tel:|\/|#)/i.test(trimmed)) return true;
  if (/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})+$/.test(trimmed)) return true;
  if (/^[A-Z0-9_.:+/-]{2,}$/.test(trimmed)) return true;
  if (/^#[0-9a-f]{3,8}$/i.test(trimmed)) return true;
  return false;
}

function collectUserFacingStrings(node, leafName, containerName, result) {
  const value = unwrapExpression(node);
  if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) {
    if (!isMachineString(value.text, leafName, containerName)) result.push(value.text.trim());
    return;
  }
  if (ts.isTemplateExpression(value)) {
    const text = [value.head.text, ...value.templateSpans.map((span) => span.literal.text)].join(" ").trim();
    if (text && !isMachineString(text, leafName, containerName)) result.push(text);
    return;
  }
  if (ts.isArrayLiteralExpression(value)) {
    for (const element of value.elements) collectUserFacingStrings(element, leafName, containerName, result);
    return;
  }
  if (!ts.isObjectLiteralExpression(value)) return;
  for (const property of value.properties) {
    if (ts.isPropertyAssignment(property)) {
      collectUserFacingStrings(
        property.initializer,
        staticPropertyName(property.name),
        containerName,
        result,
      );
    }
  }
}

function localeProperties(node) {
  const result = [];
  for (const property of node.properties) {
    if (!ts.isPropertyAssignment(property)) continue;
    const name = staticPropertyName(property.name);
    if (name && PRODUCT_LOCALE_SET.has(name)) result.push({ locale: name, property });
  }
  return result;
}

function locationOf(sourceFile, node) {
  const position = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return { line: position.line + 1, column: position.character + 1 };
}

function addViolation(violations, sourceFile, relativePath, node, rule, message) {
  const location = locationOf(sourceFile, node);
  violations.push(Object.freeze({
    file: relativePath,
    line: location.line,
    column: location.column,
    rule,
    message,
  }));
}

function scanSourceFile(sourceFile, relativePath, violations) {
  for (const diagnostic of sourceFile.parseDiagnostics ?? []) {
    const start = diagnostic.start ?? 0;
    const location = sourceFile.getLineAndCharacterOfPosition(start);
    violations.push(Object.freeze({
      file: relativePath,
      line: location.line + 1,
      column: location.character + 1,
      rule: "parse-error",
      message: ts.flattenDiagnosticMessageText(diagnostic.messageText, " "),
    }));
  }

  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const name = calledName(node.expression);
      const literalLocale = node.arguments.length > 0 ? staticString(node.arguments[0]) : null;
      if (name && LITERAL_LOCALE_CALLEES.has(name) && literalLocale && PRODUCT_LOCALE_SET.has(literalLocale)) {
        addViolation(
          violations,
          sourceFile,
          relativePath,
          node,
          "literal-locale-call",
          `${name}(${JSON.stringify(literalLocale)}) hard-codes a product locale.`,
        );
      }
    }

    if (
      ts.isBinaryExpression(node)
      && LOCALE_COMPARISON_OPERATORS.has(node.operatorToken.kind)
      && !isInsideLocaleResolver(node)
    ) {
      const leftLocaleName = localeLikeName(node.left);
      const rightLocaleName = localeLikeName(node.right);
      const leftLiteral = staticString(node.left);
      const rightLiteral = staticString(node.right);
      const comparedName = leftLocaleName && rightLiteral && PRODUCT_LOCALE_SET.has(rightLiteral)
        ? leftLocaleName
        : rightLocaleName && leftLiteral && PRODUCT_LOCALE_SET.has(leftLiteral)
          ? rightLocaleName
          : null;
      const literalLocale = leftLocaleName && rightLiteral && PRODUCT_LOCALE_SET.has(rightLiteral)
        ? rightLiteral
        : rightLocaleName && leftLiteral && PRODUCT_LOCALE_SET.has(leftLiteral)
          ? leftLiteral
          : null;
      if (comparedName && literalLocale) {
        addViolation(
          violations,
          sourceFile,
          relativePath,
          node,
          "literal-locale-comparison",
          `${comparedName} is compared directly with ${JSON.stringify(literalLocale)}.`,
        );
      }
    }

    if (relativePath.endsWith(".tsx") && ts.isObjectLiteralExpression(node)) {
      const properties = localeProperties(node);
      const localeNames = [...new Set(properties.map((item) => item.locale))];
      if (localeNames.length >= 2) {
        const samples = [];
        const containerName = objectContextName(node);
        for (const { property } of properties) {
          collectUserFacingStrings(property.initializer, null, containerName, samples);
        }
        if (samples.length > 0) {
          const sample = samples[0].length > 54 ? `${samples[0].slice(0, 51)}…` : samples[0];
          addViolation(
            violations,
            sourceFile,
            relativePath,
            node,
            "inline-locale-copy-map",
            `inline copy map declares ${localeNames.join(", ")} (sample: ${JSON.stringify(sample)}).`,
          );
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
}

export function scanLocaleArchitecture(projectRoot = DEFAULT_PROJECT_ROOT) {
  const absoluteRoot = resolve(projectRoot);
  const files = collectSourceFiles(absoluteRoot);
  const violations = [];

  for (const file of files) {
    const source = readFileSync(file.absolutePath, "utf8");
    const sourceFile = ts.createSourceFile(
      file.absolutePath,
      source,
      ts.ScriptTarget.Latest,
      true,
      file.relativePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    scanSourceFile(sourceFile, file.relativePath, violations);
  }

  violations.sort((left, right) =>
    left.file.localeCompare(right.file)
    || left.line - right.line
    || left.column - right.column
    || left.rule.localeCompare(right.rule));

  return Object.freeze({
    files: files.length,
    violations: Object.freeze(violations),
  });
}

export function formatLocaleArchitectureViolation(violation) {
  return `${violation.file}:${violation.line}:${violation.column} [${violation.rule}] ${violation.message}`;
}

export function verifyLocaleArchitecture(projectRoot = DEFAULT_PROJECT_ROOT) {
  const result = scanLocaleArchitecture(projectRoot);
  if (result.violations.length > 0) {
    const details = result.violations.map(formatLocaleArchitectureViolation).join("\n- ");
    throw new Error(`Locale architecture gate failed (${result.violations.length}):\n- ${details}`);
  }
  return Object.freeze({ files: result.files, violations: 0 });
}

const invokedPath = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href
  : undefined;

if (import.meta.url === invokedPath) {
  try {
    const summary = verifyLocaleArchitecture();
    console.log(`locale architecture verified: ${JSON.stringify(summary)}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
