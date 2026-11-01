import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
let failed = false;
const graph = new Map();
async function walk(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (["node_modules", "dist", ".turbo"].includes(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) await walk(p);
    else if (/\.(ts|tsx|mjs|json)$/.test(p)) {
      const source = await readFile(p, "utf8");
      if (e.name === "package.json") {
        const manifest = JSON.parse(source);
        const own = manifest.name;
        for (const dep of Object.keys({
          ...manifest.dependencies,
          ...manifest.devDependencies,
        })) {
          if (/posfac/i.test(dep)) {
            console.error(`${p}: forbidden package ${dep}`);
            failed = true;
          }
          if (own && dep.startsWith("@kdsfac/")) {
            if (!graph.has(own)) graph.set(own, new Set());
            graph.get(own).add(dep);
          }
        }
      }
      const imports = [
        ...source.matchAll(
          /(?:from\s*|import\s*\(|require\s*\()\s*['"]([^'"]+)/g,
        ),
      ].map((m) => m[1]);
      for (const value of imports) {
        let reason = "";
        if (/posfac/i.test(value)) reason = "External platform coupling";
        if (
          /apps\/(web|mobile|desktop)/.test(p) &&
          /@kdsfac\/(database|config)|apps\/api/.test(value)
        )
          reason = "Client importing server internals";
        if (
          p.startsWith("packages/domain/") &&
          !p.endsWith(".test.ts") &&
          !value.startsWith(".")
        )
          reason = "Pure domain importing external runtime";
        const module = p.match(/modules\/([^/]+)\//)?.[1];
        if (module) {
          const target =
            value.match(/(?:^|\/)modules\/([^/]+)\//)?.[1] ??
            value.match(/^\.\.\/([^/]+)\/index\.js$/)?.[1];
          if (target && target !== module) {
            if (!graph.has(module)) graph.set(module, new Set());
            graph.get(module).add(target);
          }
        }
        if (
          module &&
          /\.\.\/.*\/(infrastructure|domain|application)\//.test(value)
        )
          reason = "Cross-module internal import";
        if (reason) {
          console.error(`${p}: ${reason}: ${value}`);
          failed = true;
        }
      }
      if (
        /(?:https?:\/\/[^\s'"]*posfac|POSFAC_(?:URL|SECRET|DATABASE))/.test(
          source,
        )
      ) {
        console.error(`${p}: forbidden runtime coupling`);
        failed = true;
      }
    }
  }
}
await walk("apps");
await walk("packages");
const done = new Set(),
  visiting = new Set();
function visit(node) {
  if (visiting.has(node)) {
    console.error(`Module cycle at ${node}`);
    failed = true;
    return;
  }
  if (done.has(node)) return;
  visiting.add(node);
  for (const target of graph.get(node) ?? []) visit(target);
  visiting.delete(node);
  done.add(node);
}
for (const node of graph.keys()) visit(node);
if (failed) process.exitCode = 1;
else console.log("Dependency boundaries passed");
