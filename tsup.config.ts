import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/cli.ts"],
  format: ["esm"],
  dts: true,
  sourcemap: true,
  clean: true,
  target: "es2022",
  platform: "node",
  async onSuccess() {
    for (const name of readdirSync("dist")) {
      if (!name.endsWith(".js")) continue;
      const path = `dist/${name}`;
      const source = readFileSync(path, "utf8");
      if (!source.includes('from "sqlite"')) continue;
      writeFileSync(path, source.replaceAll('from "sqlite"', 'from "node:sqlite"'));
    }
  },
});
