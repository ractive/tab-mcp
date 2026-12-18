import { version } from "../../package.json" with { type: "json" };

/**
 * Server-rendered HTML for `/authorize` (threat model A7): every value is
 * escaped, the only script is the code field's (DEC-211, allowed by its
 * hash), and the headers forbid framing, any other code and foreign form
 * targets.
 */

/** A CSP hash source for an inline script: `'sha256-…'` of its text. */
export function scriptHash(script: string): string {
	const digest = new Bun.CryptoHasher("sha256").update(script).digest("base64");
	return `'sha256-${digest}'`;
}

/**
 * The stylesheet's URL. The version in the query keeps a cached sheet from
 * an older relay away from newer pages; routes match the path only.
 */
export const STYLESHEET: string = `/authorize.css?v=${version}`;

const ESCAPES: Record<string, string> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&#39;",
};

/** Escape text for HTML element content and quoted attribute values. */
export function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

/**
 * The stylesheet at `/authorize.css` (`style-src 'self'`). The rules under
 * `.home` are for the relay's front page only.
 */
export const AUTHORIZE_CSS = `:root { color-scheme: light dark; --accent: #1d4ed8; --error: #b91c1c; }
@media (prefers-color-scheme: dark) { :root { --accent: #93b4ff; --error: #fca5a5; } }
* { box-sizing: border-box; }
body { margin: 0; font: 1rem/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; background: Canvas; color: CanvasText; }
main { max-width: 34rem; margin: 3rem auto; padding: 0 1rem; container-type: inline-size; }
h1 { font-size: 1.5rem; line-height: 1.25; margin: 0 0 1rem; }
p { margin: 0 0 1rem; }
code, .origin { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; overflow-wrap: anywhere; }
strong, .origin { unicode-bidi: isolate; }
.help { color: GrayText; font-size: 0.9rem; }
.error { color: var(--error); font-weight: 600; }
label { display: block; font-weight: 600; margin-bottom: 0.25rem; }
.code-field { display: inline-block; position: relative; max-width: 100%; vertical-align: top; }
.code-field input { font: 1.5rem/1.2 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: 0.2em; width: calc(12ch + 2.4em + 1rem + 4px); max-width: 100%; padding: 0.4rem 0.5rem; border: 2px solid GrayText; border-radius: 0.4rem; background: Field; color: FieldText; }
.code-boxes { display: none; }
.code-field.enhanced { font: min(1.5rem, 5.6vw)/1 ui-monospace, SFMono-Regular, Menlo, monospace; }
.code-field.enhanced { font: min(1.5rem, calc((100cqi - 2px) / 14.6))/1 ui-monospace, SFMono-Regular, Menlo, monospace; }
.code-field.enhanced input { position: relative; font: inherit; letter-spacing: 1.5ch; width: calc(23.25ch + 2px); height: 1.8em; padding: 0 0 0 0.75ch; border: 0; background: transparent; }
.code-field.enhanced input:focus-visible { outline: none; }
.code-field.enhanced:has(.at) input { caret-color: transparent; }
.code-field.enhanced .code-boxes { display: flex; position: absolute; top: 0; bottom: 0; left: 0; width: 22.5ch; pointer-events: none; border-radius: 0.4rem; }
.code-field.enhanced:has(input:focus-visible) .code-boxes { outline: 3px solid var(--accent); outline-offset: 2px; }
.code-boxes > span { position: relative; width: 2.1ch; margin: 0 0.2ch; border: 2px solid GrayText; border-radius: 0.3em; background: Field; }
.code-boxes > .code-dash { display: flex; align-items: center; justify-content: center; border-color: transparent; background: none; }
.code-boxes > .code-dash::before { content: ""; width: 0.8ch; border-top: 2px solid GrayText; }
.code-field.has-dash .code-dash::before { visibility: hidden; }
.code-boxes > .at { border-color: var(--accent); }
.code-boxes > .at::before { content: ""; position: absolute; top: 50%; height: 1.1em; margin-top: -0.55em; left: calc((50% - 0.5ch - max(1px, 0.085em)) / 2); border-left: max(1px, 0.085em) solid FieldText; animation: code-blink 1.1s steps(1) infinite; }
.code-boxes > .at.caret-after::before { left: calc(50% + 0.5ch + (50% - 0.5ch - max(1px, 0.085em)) / 2); }
.code-boxes > .at.caret-empty::before { left: calc(50% - max(1px, 0.085em) / 2); }
@keyframes code-blink { 0% { opacity: 1; } 50% { opacity: 0; } 100% { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .code-boxes > .at::before { animation: none; } }
@media (forced-colors: active) {
  .code-field.enhanced input { forced-color-adjust: none; color: CanvasText; }
  .code-field.enhanced:has(input:focus-visible) .code-boxes { outline-color: Highlight; }
  .code-boxes { forced-color-adjust: none; }
  .code-boxes > span { border-color: CanvasText; background: Canvas; }
  .code-boxes > .code-dash { border-color: transparent; background: none; }
  .code-boxes > .code-dash::before { border-color: CanvasText; }
  .code-boxes > .at { border-color: Highlight; }
  .code-boxes > .at::before { border-left-color: CanvasText; }
}
input[type="text"]:focus-visible, button:focus-visible, a:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
.actions { display: flex; gap: 0.75rem; flex-wrap: wrap; margin: 1.5rem 0 1.25rem; }
.alternative { border-top: 1px solid GrayText; margin-top: 1.5rem; padding-top: 0.25rem; }
h2 { font-size: 1.15rem; line-height: 1.3; margin: 1.5rem 0 0.75rem; }
fieldset { border: 0; padding: 0; margin: 0 0 1rem; min-width: 0; }
legend { font-weight: 600; padding: 0; margin-bottom: 0.5rem; }
label.choice { display: flex; gap: 0.5rem; align-items: baseline; font-weight: 400; overflow-wrap: anywhere; margin-bottom: 0.5rem; }
input[type="radio"]:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
button, .button { font: inherit; padding: 0.5rem 1.25rem; border-radius: 0.4rem; border: 2px solid var(--accent); cursor: pointer; text-decoration: none; display: inline-block; }
button.primary, .button.primary { background: var(--accent); color: Canvas; }
button.secondary, .button:not(.primary) { background: transparent; color: var(--accent); }
footer { margin-top: 2.5rem; font-size: 0.85rem; color: GrayText; }
.home a { color: var(--accent); }
.home .brand { display: flex; align-items: center; gap: 1rem; margin-bottom: 1.5rem; }
.home .brand img { border-radius: 12px; }
.home .brand h1, .home .brand p { margin: 0; }
.home .lead { font-size: 1.15rem; }
.home .flow { display: flex; align-items: center; margin: 2rem 0; font-size: 0.95rem; }
.home .node { flex: none; padding: 0.5rem 0.8rem; border: 2px solid GrayText; border-radius: 0.5rem; font-weight: 600; }
.home .node.relay { background: var(--accent); border-color: var(--accent); color: Canvas; }
.home .link { flex: 1; min-width: 4.5rem; position: relative; padding: 0 0.6rem 1.6rem; text-align: center; font-size: 0.8rem; line-height: 1.5; color: GrayText; }
.home .link::before { content: ""; position: absolute; left: 0.4rem; right: 0.5rem; top: calc(50% - 1px); border-top: 2px solid GrayText; }
.home .link::after { content: ""; position: absolute; right: 0.35rem; top: calc(50% - 5px); border: 5px solid transparent; border-left: 8px solid GrayText; border-right: 0; }
@media (max-width: 30rem) {
  .home .flow { flex-direction: column; align-items: flex-start; }
  .home .link { min-width: 0; margin-left: 1rem; padding: 0.6rem 0 0.75rem 1.25rem; text-align: left; }
  .home .link::before { left: 0; right: auto; top: 0.2rem; bottom: 0.6rem; border-top: 0; border-left: 2px solid GrayText; }
  .home .link::after { left: -4px; right: auto; top: auto; bottom: 0.2rem; border: 5px solid transparent; border-top: 8px solid GrayText; border-bottom: 0; }
}
`;

/** What differs between the relay's HTML pages. */
export interface PageHeaderOptions {
	/** Where the page's form may post (`form-action`); none given: `'none'`. */
	formAction?: readonly string[];
	/**
	 * Hash sources (`'sha256-…'`) of the page's inline scripts: a page with
	 * none gets no `script-src`, so `default-src 'none'` forbids every script.
	 */
	scripts?: readonly string[];
	/** Default `no-store`. */
	cacheControl?: string;
}

/**
 * Security headers of every HTML page of the relay: the home page and every
 * `/authorize` response (threat model A7). `nosniff` is added to every
 * response in one place (`headers.ts`).
 */
export function pageHeaders(options: PageHeaderOptions = {}): Headers {
	const { formAction = [], scripts = [], cacheControl = "no-store" } = options;
	const policy = [
		"default-src 'none'",
		...(scripts.length === 0 ? [] : [`script-src ${scripts.join(" ")}`]),
		"style-src 'self'",
		"img-src 'self'",
		"base-uri 'none'",
		"frame-ancestors 'none'",
		`form-action ${formAction.length === 0 ? "'none'" : formAction.join(" ")}`,
	].join("; ");
	return new Headers({
		"content-type": "text/html; charset=utf-8",
		"content-security-policy": policy,
		"x-frame-options": "DENY",
		// Not no-referrer: browsers then send `Origin: null` on the sign-in
		// page's form post, which the origin check must refuse. same-origin
		// still sends nothing to the client's redirect or to another site.
		"referrer-policy": "same-origin",
		"cache-control": cacheControl,
	});
}

/** A complete page; `body` must already be escaped. */
export function renderPage(title: string, body: string): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="${STYLESHEET}">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
</head>
<body>
<main>
${body}
<footer>tab-mcp relay. It passes requests between AI apps and web pages and does not store their contents.</footer>
</main>
</body>
</html>`;
}
