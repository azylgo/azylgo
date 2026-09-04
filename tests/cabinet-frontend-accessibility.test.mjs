import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("workspace shell keeps landmarks, current-page semantics and mobile navigation", async () => {
  const [shell, shellCss, state, stateCss] = await Promise.all([
    read("../shared/ui/WorkspaceShell.tsx"),
    read("../shared/ui/WorkspaceShell.module.css"),
    read("../shared/ui/CabinetState.tsx"),
    read("../shared/ui/CabinetState.module.css"),
  ]);
  assert.match(shell, /<header/);
  assert.match(shell, /<nav aria-label=/);
  assert.match(shell, /<main/);
  assert.match(shell, /aria-current=\{current \? "page"/);
  assert.match(shell, /<details/);
  assert.match(shellCss, /padding-inline|margin-inline|inset-block/);
  assert.match(shellCss, /\[dir="rtl"\]/);
  assert.match(shellCss, /@media \(max-width: 54rem\)/);
  assert.match(shellCss + stateCss, /prefers-reduced-motion/);
  assert.match(state, /aria-live="polite"/);
  assert.match(state, /role="alert"/);
  assert.match(state, /error\.requestId/);
});

test("page studio supports keyboard-operable reorder and does not rely on color", async () => {
  const source = await read("../app/konto/documents/DocumentStudioScreen.tsx");
  assert.match(source, /<button/);
  assert.match(source, /aria-label=\{copy\.actions\.moveEarlier\}/);
  assert.match(source, /aria-label=\{copy\.actions\.moveLater\}/);
  assert.match(source, /aria-label=\{copy\.actions\.rotate\}/);
  assert.match(source, /CabinetFailure/);
  assert.match(source, /VERSION_REQUIRED/);
});
