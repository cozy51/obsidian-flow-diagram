import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const json = (file: string) => JSON.parse(read(file));

// BRAT / Obsidian は manifest.json の version と同名のリリースから更新を取得する
describe("配布用のバージョン", () => {
	const manifest = json("manifest.json");

	it("x.y.z 形式で、各ファイルの値が一致する", () => {
		expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
		expect(json("package.json").version).toBe(manifest.version);
		expect(json("package-lock.json").version).toBe(manifest.version);
		expect(json("versions.json")[manifest.version]).toBe(manifest.minAppVersion);
	});

	it("CHANGELOG.md に該当バージョンの節がある", () => {
		expect(read("CHANGELOG.md")).toContain(`## [${manifest.version}]`);
	});
});
