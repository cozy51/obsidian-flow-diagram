import esbuild from "esbuild";
import fs from "node:fs";

await esbuild.build({
	entryPoints: ["scripts/harness.tsx"],
	bundle: true,
	format: "iife",
	outfile: "harness/dist/harness.js",
	define: { "process.env.NODE_ENV": '"development"' },
});
const css = fs.readFileSync("harness/dist/harness.css", "utf8") + fs.readFileSync("src/styles.css", "utf8");
fs.writeFileSync("harness/dist/all.css", css);
const vars = `body{--background-primary:#fff;--background-primary-alt:#fafafa;--background-secondary:#f4f4f6;--background-modifier-border:#ddd;--text-normal:#222;--text-muted:#666;--text-faint:#999;--text-on-accent:#fff;--interactive-accent:#7b6cd9;--interactive-accent-hover:#6a5bc8;--radius-s:4px;--radius-m:8px;--font-ui-small:13px;--font-ui-smaller:12px;font-family:sans-serif;margin:16px}
body.theme-dark{--background-primary:#1e1e1e;--background-primary-alt:#242424;--background-secondary:#262626;--background-modifier-border:#3a3a3a;--text-normal:#ddd;--text-muted:#aaa;--text-faint:#777}`;
fs.writeFileSync(
	"harness/dist/index.html",
	`<!DOCTYPE html><html><head><meta charset="utf-8"><style>${vars}</style><link rel="stylesheet" href="all.css"></head>
<body><div id="app"></div><script>window.__code = decodeURIComponent(location.hash.slice(1)) || ${JSON.stringify(
		'flowchart LR\n    A["現象・仮説"] --> B["原因1"]\n    A --> C["原因2"]\n    B --> D["根本原因"]\n    subgraph S ["グループ"]\n        C\n    end',
	)};</script><script src="harness.js"></script></body></html>`,
);
console.log("harness/dist/index.html");
