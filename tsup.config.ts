import { readFileSync, writeFileSync } from "node:fs";
import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  dts: true,
  sourcemap: true,
  clean: true,
  target: "es2022",
  platform: "node",
  async onSuccess() {
    const path = "dist/index.js";
    const source = readFileSync(path, "utf8").replaceAll(
      'from "sqlite"',
      'from "node:sqlite"',
    );
    writeFileSync(path, source);
  },
});
