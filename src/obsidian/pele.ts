/**
 * Obsidian 1.15 以降の mermaid 描画への対応。
 *
 * 1.15 以降の Obsidian は ```mermaid ブロックを独自エンジン Pele（`window.pele`、
 * npm パッケージ `pele`、MIT）で描画し、閲覧モード・Live Preview とも
 * `pele.mount(el, source, opts)` を呼ぶ。この経路では
 * `registerMarkdownCodeBlockProcessor("mermaid")` が呼ばれないため、
 * `window.pele` を包んで flowchart のブロックだけを本プラグインの表示に差し替える。
 * flowchart 以外の図は Pele の描画をそのまま使う。
 *
 * `window.pele` は Obsidian の内部 API。将来変わった場合はフックが効かなくなり、
 * 標準の描画に戻る（データは失われない）。
 */

export interface PeleRenderResult {
	svg: string;
	width?: number;
	height?: number;
}

export interface PeleMounted {
	readonly result: unknown;
	readonly source: string;
	readonly error: unknown;
	readonly zoom: unknown;
	update(text: string, options?: unknown): void;
	refresh(): void;
	destroy(): void;
}

export interface PeleMountOptions {
	onRender?: (result: unknown) => void;
	onError?: (error: unknown) => void;
	[key: string]: unknown;
}

export interface PeleApi {
	mount(el: HTMLElement, text: string, options?: PeleMountOptions): PeleMounted;
	parse?(text: string, options?: unknown): unknown;
	render?(text: string, options?: unknown): PeleRenderResult;
}

const HOOK_KEY = "__flowDiagramPeleHook";
const ORIGINAL_KEY = "__flowDiagramPeleOriginal";

type PeleGlobal = typeof globalThis & {
	pele?: PeleApi;
	[HOOK_KEY]?: PeleApi;
	[ORIGINAL_KEY]?: PeleApi;
};

const g = globalThis as PeleGlobal;

/** 本プラグインが包む前の Pele（なければ現在の window.pele） */
export function originalPele(): PeleApi | null {
	const p = g[ORIGINAL_KEY] ?? g.pele;
	return p && typeof p.mount === "function" ? p : null;
}

/**
 * `window.pele.mount` を差し替える。`mount` が null を返した場合は元の Pele で描画する。
 * Pele は遅れて読み込まれるため、見つかるまで待つ。戻り値は解除関数。
 */
export function hookPele(
	mount: (el: HTMLElement, source: string, opts: PeleMountOptions | undefined, original: PeleApi) => PeleMounted | null,
	onHooked: () => void,
): () => void {
	const tryHook = (): boolean => {
		const pele = g.pele;
		if (!pele || typeof pele.mount !== "function") return false;
		if (g[HOOK_KEY] && g.pele === g[HOOK_KEY]) return true;
		// Pele のエクスポートは getter のみで書き換えられないため、プロトタイプ継承で包む
		const wrapper = Object.create(pele) as PeleApi;
		Object.defineProperty(wrapper, "mount", {
			value: (el: HTMLElement, source: string, opts?: PeleMountOptions) => {
				let mounted: PeleMounted | null = null;
				try {
					mounted = mount(el, source, opts, pele);
				} catch (e) {
					console.error("[flow-diagram] failed to mount", e);
				}
				return mounted ?? pele.mount(el, source, opts);
			},
			writable: true,
			configurable: true,
			enumerable: true,
		});
		g[ORIGINAL_KEY] = pele;
		g[HOOK_KEY] = wrapper;
		g.pele = wrapper;
		onHooked();
		return true;
	};

	let timer: number | null = null;
	if (!tryHook()) {
		let tries = 0;
		timer = window.setInterval(() => {
			// 古い Obsidian（Pele なし）では 1 分で諦める。その場合はコードブロックプロセッサで描画される
			if (tryHook() || ++tries > 300) {
				if (timer !== null) window.clearInterval(timer);
				timer = null;
			}
		}, 200);
	}

	return () => {
		if (timer !== null) window.clearInterval(timer);
		if (g[HOOK_KEY] && g.pele === g[HOOK_KEY]) g.pele = g[ORIGINAL_KEY];
		delete g[HOOK_KEY];
		delete g[ORIGINAL_KEY];
	};
}
