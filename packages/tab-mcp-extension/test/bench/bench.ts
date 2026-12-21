/**
 * The scripted benchmark of browser control (iteration 57, layer 1 of
 * kb/research/browser-performance-2026-12.md): the tools called as an ideal
 * AI app would, on fixed pages, no model. Per call the milliseconds from
 * the AI app's request to its answer (through the relay, the worker and the
 * page), the result's characters and estimated tokens. The browser test
 * (extension.browser.test.ts) fails when a result grows past its budget in
 * characters; times are printed, not checked (too noisy for CI).
 *
 * Reading, and since iteration 59 PR 2 a click's answer on a page with a
 * large change. No result over `MAX_RESULT` (Claude Code's limit before it
 * writes a result to a file).
 */

/** No result of the benchmark is longer, whatever its budget. */
export const MAX_RESULT = 50_000;

export interface BenchResult {
	isError?: boolean;
	content: { type: string; text?: string; data?: string }[];
}

export interface BenchCall {
	/** What the line of the table says. */
	task: string;
	/** The page under `/bench/` (or `control.html` of test/pages), and its query. */
	page: string;
	tool: "browser_snapshot" | "browser_screenshot" | "browser_act";
	args?: Record<string, unknown>;
	/**
	 * With `browser_act`: a click on the element of this name, its
	 * reference from a snapshot before (not timed); a fresh tab each run.
	 */
	click?: string;
	/** The tab behind another one, not in front. */
	behind?: boolean;
	/** At most this many characters (text, or the picture's base64). */
	budget: number;
	/** The result must contain this. */
	expect?: string;
}

/**
 * Tokens of a text, estimated: about 3.6 characters a token for page text
 * and outlines (the plan's 50,000 characters, 12,000 to 14,000 tokens).
 * A picture: (width × height) / 750, Anthropic's estimate for images.
 */
export const textTokens = (chars: number) => Math.ceil(chars / 3.6);
export const pictureTokens = (width: number, height: number) =>
	Math.ceil((width * height) / 750);

export const BENCH_CALLS: BenchCall[] = [
	{
		task: "control page, whole",
		page: "control.html",
		tool: "browser_snapshot",
		budget: 1_300,
		expect: 'button "Add one"',
	},
	{
		task: "ten-field form, whole",
		page: "bench/form.html",
		tool: "browser_snapshot",
		budget: 1_300,
		expect: 'checkbox "I accept the terms"',
	},
	{
		task: "ten-field form, only controls",
		page: "bench/form.html",
		tool: "browser_snapshot",
		args: { only: "controls" },
		budget: 900,
		expect: 'button "Create account"',
	},
	{
		task: "form with WebMCP fill_form, whole",
		page: "bench/form.html?webmcp",
		tool: "browser_snapshot",
		budget: 1_400,
		expect:
			"This page offers 1 tool of its own: fill_form; call them with webmcp_call (arguments: webmcp_tools); prefer them.",
	},
	{
		task: "catalogue (70 of 200 items), whole",
		page: "bench/catalogue.html",
		tool: "browser_snapshot",
		budget: 11_000,
		expect: "Page 3",
	},
	{
		task: "catalogue, find one item",
		page: "bench/catalogue.html",
		tool: "browser_snapshot",
		args: { find: "model 137" },
		budget: 400,
		expect: "Mirror model 137",
	},
	{
		task: "wizard, first step",
		page: "bench/wizard.html",
		tool: "browser_snapshot",
		budget: 700,
		expect: 'button "Next"',
	},
	{
		task: "long article (~110,000 characters), whole",
		page: "bench/article.html",
		tool: "browser_snapshot",
		budget: 50_000,
		expect: "(cut: ",
	},
	{
		task: "long article, find the fact",
		page: "bench/article.html",
		tool: "browser_snapshot",
		args: { find: "last keeper" },
		budget: 1_000,
		expect: "left the tower in 1987",
	},
	{
		task: "control page, whole, tab behind",
		page: "control.html",
		tool: "browser_snapshot",
		behind: true,
		budget: 1_300,
		expect: 'button "Add one"',
	},
	// The diff cliff (iteration 59, PR 2): changes over 4,000 characters
	// were the whole page; now the part that holds them, or the first ones.
	{
		task: "a click that opens a dialog of ~6,000 characters",
		page: "bench/dialog.html",
		tool: "browser_act",
		click: "Edit shipping profile",
		budget: 8_000,
		expect: 'button "Save profile"',
	},
	{
		task: "a click in a single-page app's menu (another view)",
		page: "bench/spa.html",
		tool: "browser_act",
		click: "Pricing and availability",
		budget: 6_500,
		expect: "The address changed to",
	},
	{
		task: "control page, picture",
		page: "control.html",
		tool: "browser_screenshot",
		budget: 640 * 1024,
	},
];

export interface BenchRow {
	task: string;
	/** The first run's milliseconds, and the median of all runs. */
	first: number;
	ms: number;
	chars: number;
	tokens: number;
	budget: number;
}

export const median = (values: number[]) => {
	const sorted = [...values].sort((a, b) => a - b);
	return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

/** A row's size: the text's characters, or a picture's base64 and its pixels. */
export function sizeOf(result: BenchResult): { chars: number; tokens: number } {
	const image = result.content.find((c) => c.type === "image");
	if (image) {
		const text = result.content.find((c) => c.type === "text")?.text ?? "";
		const [, w, h] = /(\d+)×(\d+) pixels/.exec(text) ?? [];
		return {
			chars: image.data?.length ?? 0,
			tokens: pictureTokens(Number(w ?? 0), Number(h ?? 0)),
		};
	}
	const chars = result.content.reduce((n, c) => n + (c.text?.length ?? 0), 0);
	return { chars, tokens: textTokens(chars) };
}

/** The table, as Markdown, for kb/research and the PR. */
export function table(rows: BenchRow[]): string {
	const lines = [
		"| Task | ms (first) | ms (median) | Characters | Tokens (est.) | Budget |",
		"| --- | ---: | ---: | ---: | ---: | ---: |",
		...rows.map(
			(r) =>
				`| ${r.task} | ${r.first.toFixed(0)} | ${r.ms.toFixed(0)} | ${r.chars.toLocaleString("en")} | ${r.tokens.toLocaleString("en")} | ${r.budget.toLocaleString("en")} |`,
		),
	];
	return lines.join("\n");
}
