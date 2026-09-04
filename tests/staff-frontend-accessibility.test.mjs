import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("staff shell provides landmarks, skip navigation, current-page semantics and native mobile navigation", async () => {
  const [shell, globals, styles] = await Promise.all([
    read("../staff/components/StaffShell.tsx"),
    read("../staff/app/globals.css"),
    read("../staff/components/StaffShell.module.css"),
  ]);
  assert.match(shell, /<header/);
  assert.match(shell, /<nav aria-label=/);
  assert.match(shell, /<main[^>]+id="staff-main"[^>]+tabIndex=\{-1\}/);
  assert.match(shell, /aria-current=\{current \? "page"/);
  assert.match(shell, /<details/);
  assert.match(shell, /<summary>/);
  assert.match(shell, /staff-skip-link/);
  assert.match(globals, /:focus-visible/);
  assert.match(globals, /prefers-reduced-motion/);
  assert.match(styles, /min-block-size:\s*2\.75rem/);
  assert.match(styles, /padding-inline/);
  assert.match(styles, /inset-block/);
  assert.match(styles, /@media \(max-width: 24rem\)/);
});

test("staff data states are persistent, announced and do not rely on color alone", async () => {
  const [screen, styles] = await Promise.all([
    read("../staff/components/StaffScreen.tsx"),
    read("../staff/components/StaffScreen.module.css"),
  ]);
  assert.match(screen, /role=\{role\}/);
  assert.match(screen, /aria-live=/);
  assert.match(screen, /aria-busy=/);
  assert.match(screen, /<button type="button" onClick=/);
  assert.match(screen, /<time dateTime=/);
  assert.match(screen, /<bdi>/);
  assert.match(screen, /aria-labelledby=/);
  assert.match(screen, /session\.kind === "loading"/);
  assert.match(screen, /session\.kind === "error"/);
  assert.match(screen, /!allowed/);
  assert.match(screen, /state\.kind === "ready"/);
  assert.match(styles, /border[^;]+warning-amber/);
  assert.match(styles, /\.statusField dd/);
});
