/** "fill:#f9f,stroke:#333" 形式のスタイル文字列の操作 */

export type Props = [string, string][];

export function parseProps(s: string): Props {
	const out: Props = [];
	for (const part of s.split(",")) {
		const i = part.indexOf(":");
		if (i < 0) continue;
		const k = part.slice(0, i).trim();
		const v = part.slice(i + 1).trim();
		if (k) out.push([k, v]);
	}
	return out;
}

export function stringifyProps(p: Props): string {
	return p.map(([k, v]) => `${k}:${v}`).join(",");
}

/** 後の指定で上書きしてマージする（キーの順序は最初の出現順） */
export function mergeProps(a: string, b: string): string {
	const out = parseProps(a);
	for (const [k, v] of parseProps(b)) {
		const i = out.findIndex(([x]) => x === k);
		if (i >= 0) out[i] = [k, v];
		else out.push([k, v]);
	}
	return stringifyProps(out);
}

export function getProp(s: string, key: string): string | undefined {
	return parseProps(s).find(([k]) => k === key)?.[1];
}

/** 値が空文字・undefined ならキーを削除する */
export function setProp(s: string, key: string, value: string | undefined): string {
	const p = parseProps(s).filter(([k]) => k !== key);
	const orig = parseProps(s);
	if (value) {
		const i = orig.findIndex(([k]) => k === key);
		if (i >= 0) {
			orig[i] = [key, value];
			return stringifyProps(orig);
		}
		p.push([key, value]);
	}
	return stringifyProps(p);
}

/** 正規化（比較用） */
export function normalizeProps(s: string): string {
	return stringifyProps(parseProps(s));
}
