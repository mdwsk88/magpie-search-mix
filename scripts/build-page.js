// Writes page/catalog.js: what the page needs to know of each search API, from
// src/vendors.js. The page runs in magpie's sandbox and can't import it.
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { VENDORS } from "../src/vendors.js"

export const CATALOG = join(import.meta.dir, "../page/catalog.js")

export function catalogScript() {
  const lines = Object.entries(VENDORS).map(([id, { name, zh, keyOptional, needsURL, base }]) =>
    `  ${JSON.stringify(id)}: ${JSON.stringify({ name, zh, keyOptional, needsURL, base: base || undefined })},`)
  return `// Written by scripts/build-page.js from src/vendors.js.\nglobalThis.mixCatalog = {\n${lines.join("\n")}\n}\n`
}

if (import.meta.main) writeFileSync(CATALOG, catalogScript())
