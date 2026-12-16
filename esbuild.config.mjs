import esbuild from "esbuild";
import builtins from "builtin-modules";
import fs from "node:fs";

const prod = process.argv[2] === "production";

/** main.css (React Flow の CSS) と src/styles.css を結合して styles.css を作る */
const stylesPlugin = {
  name: "styles",
  setup(build) {
    build.onEnd(() => {
      const parts = [];
      if (fs.existsSync("main.css")) {
        parts.push(fs.readFileSync("main.css", "utf8"));
        fs.rmSync("main.css");
      }
      parts.push(fs.readFileSync("src/styles.css", "utf8"));
      fs.writeFileSync("styles.css", parts.join("\n"));
    });
  },
};

const ctx = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian",
    "electron",
    "@codemirror/*",
    "@lezer/*",
    ...builtins,
  ],
  format: "cjs",
  target: "es2020",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  minify: prod,
  define: { "process.env.NODE_ENV": prod ? '"production"' : '"development"' },
  outfile: "main.js",
  plugins: [stylesPlugin],
});

if (prod) {
  await ctx.rebuild();
  process.exit(0);
} else {
  await ctx.watch();
}
