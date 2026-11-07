import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { copyFile, mkdir } from "node:fs/promises";
await mkdir(new URL("./dist", import.meta.url), { recursive: true });
const root = fileURLToPath(new URL(".", import.meta.url));
await build({
  entryPoints: [root + "src/main.ts"],
  outfile: root + "dist/main.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  external: ["electron", "node:*"],
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
});
await build({
  entryPoints: [root + "src/preload.ts"],
  outfile: root + "dist/preload.cjs",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  external: ["electron"],
});
await build({
  entryPoints: [root + "src/renderer.ts"],
  outfile: root + "dist/renderer.js",
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "chrome140",
});
for (const file of ["index.html", "style.css"])
  await copyFile(
    new URL("./src/" + file, import.meta.url),
    new URL("./dist/" + file, import.meta.url),
  );
