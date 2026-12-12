import esbuild from "esbuild";
import builtinModulesPackage from "builtin-modules";

const builtinModules = builtinModulesPackage.builtinModules ?? builtinModulesPackage;
const production = process.argv[2] === "production";
await esbuild.build({
  entryPoints: ["main.ts"],
  bundle: true,
  external: ["obsidian", "electron", ...builtinModules],
  format: "cjs",
  target: "es2018",
  outfile: "main.js",
  sourcemap: production ? false : "inline",
  minify: production,
});
