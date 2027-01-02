import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const file = "staging-panel.html";
const html = readFileSync(file, "utf8");
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
assert.equal(scripts.length, 1, "Expected exactly one inline script block");
assert.equal((html.match(/<\/script>/gi) || []).length, 1, "Unexpected closing script tag count");

// Parse the complete inline JavaScript without executing browser-dependent code.
new Function(scripts[0][1]);

const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
const duplicates = ids.filter((id, i) => ids.indexOf(id) !== i);
assert.deepEqual([...new Set(duplicates)], [], "Duplicate HTML IDs found");

const declaredFunctions = new Set(
  [...scripts[0][1].matchAll(/(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1])
);
const handlers = [...html.matchAll(/\bonclick="([A-Za-z_$][\w$]*)\(/g)].map((m) => m[1]);
const missingHandlers = [...new Set(handlers)].filter((name) => !declaredFunctions.has(name) && name !== "el");
assert.deepEqual(missingHandlers, [], "Inline click handler has no matching function");

const elementRefs = [...scripts[0][1].matchAll(/\\bel\\(['"]([^'"]+)['"]\\)/g)].map((m) => m[1]);
const missingElementRefs = [...new Set(elementRefs)].filter((id) => !idSet.has(id));
assert.deepEqual(missingElementRefs, [], "JavaScript references an HTML element that does not exist");

const idSet = new Set(ids);
const targets = [...html.matchAll(/data-target="([^"]+)"/g)].map((m) => m[1]);
const missingTargets = [...new Set(targets)].filter((target) => !idSet.has(target));
assert.deepEqual(missingTargets, [], "Navigation points to a missing section");

assert.equal((html.match(/\\n/g) || []).length, 0, "Literal backslash-n sequence found in HTML");
console.log("SmartCenter staging validation passed.");
console.log("Checked: JavaScript syntax, script tags, duplicate IDs, click handlers, navigation targets.");
