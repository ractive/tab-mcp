/**
 * A group grant's MCP messages (DEC-232): what the relay reads of them to
 * choose the member, and what it changes. It reads the JSON-RPC method, a
 * `tools/call`'s tool name and its `tab` argument, and the result of the
 * response to the request; it changes the `tab` argument (the member's own
 * tab id instead of `<member>:<tab>`), adds a line naming the member that
 * answered, and joins the members' `list_tabs`. Everything else passes as it
 * came. Page grants never come here: their requests and responses pass
 * byte for byte, as before.
 */

import type { RpcId } from "../exchange.ts";
import type { GroupPin } from "../protocol.ts";

/** The `_meta` key of a group grant's results that names the member that answered. */
export const ANSWERED_BY_META = "ch.ractive.tab-mcp/answeredBy";

/** What a call that cannot find its tab tells the AI app (as the extension's own text, DEC-230). */
export const LIST_TABS_HINT =
	"Call list_tabs for the tabs you may use, then pass tab with the call, or use_tab to pin one.";

/** A group's tab id, `<member>:<tab>`: a member id and a browser's own tab id. */
const GROUP_TAB = /^(m_[A-Za-z0-9_-]{1,40}):(\d{1,15})$/;

/** At most this many characters of a `tab` argument go into a text for the AI app. */
const MAX_SHOWN_TAB = 64;
/** A title in the joined `list_tabs`, as the extension cuts it. */
const MAX_TAB_TITLE = 200;
/** An address in the joined `list_tabs`, as the extension cuts it. */
const MAX_TAB_URL = 2048;
/** Tabs of one member taken from its answer, at most (the extension lists 100). */
const MAX_MEMBER_TABS = 100;

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The member and the browser's tab id of a group's tab id; `undefined` if it is none. */
export function splitTab(
	tab: string,
): { member: string; tab: string } | undefined {
	const m = GROUP_TAB.exec(tab);
	return m?.[1] === undefined || m[2] === undefined
		? undefined
		: { member: m[1], tab: m[2] };
}

/** A group's tab id. */
export function groupTab(member: string, tab: string): string {
	return `${member}:${tab}`;
}

/** A `tab` argument as a text may quote it: cut, in JSON quotes. */
export function shownTab(tab: string): string {
	return JSON.stringify(tab.slice(0, MAX_SHOWN_TAB));
}

/**
 * The tab-mcp browser extension's own tools that take a `tab` argument
 * (DEC-230): only theirs is the extension's tab id. Every other tool's
 * arguments are someone else's: a `page_<name>` tool's are the web page's
 * own input schema, where a `tab` may mean anything.
 */
export const TAB_TOOLS: ReadonlySet<string> = new Set([
	"page_info",
	"webmcp_tools",
	"webmcp_call",
	"navigate",
	"go_back",
	"go_forward",
	"reload",
	"use_tab",
]);

/**
 * The tab-mcp browser extension's app ids (`APP_ID` in the extension's
 * `protocol.ts`): Chrome's and Edge's, and Firefox's.
 */
export const EXTENSION_APPS: ReadonlySet<string> = new Set([
	"tab-mcp-extension",
	"tab-mcp-extension-firefox",
]);

/**
 * The names of the extension's browser control tools (iteration 57) start
 * with this. They take `tab` as `TAB_TOOLS` do, but only at the extension's
 * own addresses (`EXTENSION_APPS`, the app of the grant's request): at
 * another sign-in app's address a tool of such a name keeps its arguments,
 * whichever app the member that answers serves (a group may mix sign-in
 * apps). A page's tool never has such a name: the extension calls them
 * `page_<name>`.
 */
export const BROWSER_TOOL_PREFIX = "browser_";

/** Whether a tool called at an app's address takes the extension's `tab` argument. */
export function takesTab(app: string, name: string): boolean {
	return (
		TAB_TOOLS.has(name) ||
		(EXTENSION_APPS.has(app) && name.startsWith(BROWSER_TOOL_PREFIX))
	);
}

/** A `tools/call` request: its tool name and its `tab` argument, if it has one. */
export interface ToolCall {
	name: string;
	/**
	 * The `tab` argument as sent (any JSON value), for the extension's tools
	 * that take one (`takesTab`); `undefined` if there is none, and always for
	 * any other tool.
	 */
	tab: unknown;
}

/** The tool call in a request body to an app's address, or `undefined` for any other method. */
export function toolCall(body: Json, app: string): ToolCall | undefined {
	if (body["method"] !== "tools/call") return undefined;
	const params = body["params"];
	if (!isObject(params) || typeof params["name"] !== "string") {
		return undefined;
	}
	const name = params["name"];
	const args = params["arguments"];
	return {
		name,
		tab: takesTab(app, name) && isObject(args) ? args["tab"] : undefined,
	};
}

// Editing JSON text in place: the relay changes a few bytes of a body and
// keeps every other byte as it came, so that nothing passes through
// JSON.parse and JSON.stringify (which round integers above 2^53 and turn
// 1e400 into null). The body was parsed once already, so it is valid JSON.

/** Where a value is in a JSON text: from `start` to before `end`. */
interface Span {
	start: number;
	end: number;
}

function skipSpace(t: string, i: number): number {
	let j = i;
	while (j < t.length && " \t\n\r".includes(t[j] ?? "")) j++;
	return j;
}

/** The end of the string that starts at `i` (its opening quote). */
function stringEnd(t: string, i: number): number {
	let j = i + 1;
	while (j < t.length) {
		const c = t[j];
		if (c === "\\") j += 2;
		else if (c === '"') return j + 1;
		else j++;
	}
	throw new SyntaxError("unterminated string");
}

const SCALAR = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;

/** The end of the JSON value that starts at `i`. */
function valueEnd(t: string, i: number): number {
	const c = t[i];
	if (c === '"') return stringEnd(t, i);
	if (c === "{" || c === "[") {
		const close = c === "{" ? "}" : "]";
		let j = skipSpace(t, i + 1);
		if (t[j] === close) return j + 1;
		for (;;) {
			if (c === "{") {
				j = skipSpace(t, stringEnd(t, j));
				if (t[j] !== ":") throw new SyntaxError("expected :");
				j = skipSpace(t, j + 1);
			}
			j = skipSpace(t, valueEnd(t, j));
			if (t[j] === ",") j = skipSpace(t, j + 1);
			else if (t[j] === close) return j + 1;
			else throw new SyntaxError("expected , or a closing bracket");
		}
	}
	SCALAR.lastIndex = i;
	if (SCALAR.exec(t) === null) throw new SyntaxError("not a value");
	return SCALAR.lastIndex;
}

/** The value of `key` in the object at `span`: the last one, as JSON.parse takes it. */
function member(t: string, span: Span, key: string): Span | undefined {
	if (t[span.start] !== "{") return undefined;
	let found: Span | undefined;
	let j = skipSpace(t, span.start + 1);
	if (t[j] === "}") return undefined;
	for (;;) {
		const keyEnd = stringEnd(t, j);
		const name: unknown = JSON.parse(t.slice(j, keyEnd));
		j = skipSpace(t, skipSpace(t, keyEnd) + 1);
		const end = valueEnd(t, j);
		if (name === key) found = { start: j, end };
		j = skipSpace(t, end);
		if (t[j] !== ",") return found;
		j = skipSpace(t, j + 1);
	}
}

/** The value at `path` in a JSON text, or `undefined`. */
function at(t: string, path: string[]): Span | undefined {
	const start = skipSpace(t, 0);
	let span: Span | undefined = { start, end: valueEnd(t, start) };
	for (const key of path) {
		span = span === undefined ? undefined : member(t, span, key);
	}
	return span;
}

/** Whether the object or array at `span` is empty. */
function empty(t: string, span: Span): boolean {
	return skipSpace(t, span.start + 1) === span.end - 1;
}

/** `t` with each text inserted at its index (none of them the same). */
function insert(t: string, inserts: { at: number; text: string }[]): string {
	let out = t;
	for (const i of [...inserts].sort((a, b) => b.at - a.at)) {
		out = out.slice(0, i.at) + i.text + out.slice(i.at);
	}
	return out;
}

/**
 * The request text with its `tab` argument set to `tab`, every other byte
 * as it came; `undefined` if the text has no string `tab` argument there.
 */
export function withTab(text: string, tab: string): string | undefined {
	try {
		const span = at(text, ["params", "arguments", "tab"]);
		if (span === undefined || text[span.start] !== '"') return undefined;
		return (
			text.slice(0, span.start) + JSON.stringify(tab) + text.slice(span.end)
		);
	} catch {
		return undefined;
	}
}

/** A tool result with `isError` and one text: what the relay answers for a call it cannot route. */
export function toolError(rpcId: RpcId | undefined, text: string): string {
	return JSON.stringify({
		jsonrpc: "2.0",
		id: rpcId ?? null,
		result: {
			resultType: "complete",
			content: [{ type: "text", text }],
			isError: true,
		},
	});
}

/** A tool result with JSON content: one text with the JSON, the object as `structuredContent`, and more texts. */
export function toolResult(
	rpcId: RpcId | undefined,
	value: Json,
	texts: string[],
	meta: Json,
): string {
	return JSON.stringify({
		jsonrpc: "2.0",
		id: rpcId ?? null,
		result: {
			resultType: "complete",
			content: [
				{ type: "text", text: JSON.stringify(value) },
				...texts.map((text) => ({ type: "text", text })),
			],
			structuredContent: value,
			_meta: meta,
		},
	});
}

/** The JSON-RPC response to `rpcId` (it has `result` or `error`). */
function isResponseTo(v: unknown, rpcId: RpcId | undefined): v is Json {
	return (
		isObject(v) &&
		v["jsonrpc"] === "2.0" &&
		!("method" in v) &&
		("result" in v || "error" in v) &&
		v["id"] === (rpcId ?? null)
	);
}

/** The data of one event of an event stream; `undefined` for a comment or an event of another type. */
export function eventData(lines: string[]): string | undefined {
	let type = "message";
	const data: string[] = [];
	for (const line of lines) {
		if (line.startsWith(":")) continue;
		const i = line.indexOf(":");
		const name = i < 0 ? line : line.slice(0, i);
		const value = i < 0 ? "" : line.slice(i + 1).replace(/^ /, "");
		if (name === "event") type = value;
		else if (name === "data") data.push(value);
	}
	return type === "message" && data.length > 0 ? data.join("\n") : undefined;
}

/**
 * The events of an event stream as they arrive: each complete event (up
 * to its blank line) with its raw text and its lines. A line ends with LF,
 * CRLF or CR; a CR at the end of what came so far waits for the next piece,
 * which may begin with the LF of the same line end.
 */
export class EventSplitter {
	/** The incomplete event. */
	#buffer = "";
	/** Where its current line starts in `#buffer`. */
	#pos = 0;
	/** No line end in `#buffer` from `#pos` to here (a "\r" here waits for its "\n"). */
	#scan = 0;
	/** Its complete lines. */
	#lines: string[] = [];
	/** `#buffer` ends with a "\r" not yet taken as a line end. */
	#cr = false;

	/**
	 * The complete events in `text` and what came before it. Each push scans
	 * only what is new, so a large event that comes in small chunks costs
	 * its length once (review of PR 258), not once per chunk.
	 */
	push(text: string, final = false): { raw: string; lines: string[] }[] {
		// No line end in it: nothing ends, and the buffer is not read.
		if (!final && !this.#cr && !/[\r\n]/.test(text)) {
			this.#buffer += text;
			this.#scan += text.length;
			return [];
		}
		this.#buffer += text;
		const b = this.#buffer;
		const out: { raw: string; lines: string[] }[] = [];
		const re = /[\r\n]/g;
		let start = 0;
		let pos = this.#pos;
		let scan = this.#scan;
		let lines = this.#lines;
		this.#cr = false;
		for (;;) {
			re.lastIndex = scan;
			const m = re.exec(b);
			if (m === null) {
				scan = b.length;
				break;
			}
			const end = m.index;
			let next = end + 1;
			if (b[end] === "\r") {
				if (next === b.length && !final) {
					scan = end;
					this.#cr = true;
					break;
				}
				if (b[next] === "\n") next++;
			}
			if (end === pos) {
				out.push({ raw: b.slice(start, next), lines });
				lines = [];
				start = next;
			} else {
				lines.push(b.slice(pos, end));
			}
			pos = next;
			scan = next;
		}
		this.#buffer = b.slice(start);
		this.#pos = pos - start;
		this.#scan = scan - start;
		this.#lines = lines;
		if (final && this.#buffer !== "") {
			out.push({ raw: this.#buffer, lines: [] });
			this.#buffer = "";
			this.#pos = 0;
			this.#scan = 0;
			this.#lines = [];
		}
		return out;
	}
}

/**
 * The member's response with the JSON-RPC response to `rpcId` changed by
 * `edit`: in a JSON body, or as its event in an event stream (the stream's
 * other events, comments and keep-alives pass unchanged, as they come).
 * Any other body passes as it is.
 */
export async function editResponse(
	response: Response,
	rpcId: RpcId | undefined,
	edit: (text: string, message: Json) => string,
): Promise<Response> {
	const type = (response.headers.get("content-type") ?? "").toLowerCase();
	const headers = new Headers(response.headers);
	headers.delete("content-length");
	const init = { status: response.status, headers };
	if (response.body === null) return response;
	if (type.startsWith("application/json")) {
		const text = await response.text();
		let value: unknown;
		try {
			value = JSON.parse(text);
		} catch {
			return new Response(text, init);
		}
		return new Response(
			isResponseTo(value, rpcId) ? edit(text, value) : text,
			init,
		);
	}
	if (!type.startsWith("text/event-stream")) return response;
	const decoder = new TextDecoder();
	const encoder = new TextEncoder();
	const splitter = new EventSplitter();
	let edited = false;
	const pass = (
		events: { raw: string; lines: string[] }[],
		controller: TransformStreamDefaultController<Uint8Array>,
	) => {
		for (const event of events) {
			let out = event.raw;
			if (!edited) {
				const data = eventData(event.lines);
				let value: unknown;
				try {
					value = data === undefined ? undefined : JSON.parse(data);
				} catch {
					value = undefined;
				}
				if (data !== undefined && isResponseTo(value, rpcId)) {
					edited = true;
					const changed = edit(data, value);
					if (changed !== data) out = withData(event.lines, changed);
				}
			}
			controller.enqueue(encoder.encode(out));
		}
	};
	const stream = response.body.pipeThrough(
		new TransformStream<Uint8Array, Uint8Array>({
			transform(chunk, controller) {
				pass(
					splitter.push(decoder.decode(chunk, { stream: true })),
					controller,
				);
			},
			flush(controller) {
				pass(splitter.push(decoder.decode(), true), controller);
			},
		}),
	);
	return new Response(stream, init);
}

/**
 * The JSON-RPC response to `rpcId` in a member's body text: a JSON body, or
 * an event of an event stream. `undefined` if there is none.
 */
export function findResponse(
	text: string,
	contentType: string,
	rpcId: RpcId | undefined,
): Json | undefined {
	const type = contentType.toLowerCase();
	if (type.startsWith("application/json")) {
		try {
			const value: unknown = JSON.parse(text);
			return isResponseTo(value, rpcId) ? value : undefined;
		} catch {
			return undefined;
		}
	}
	if (!type.startsWith("text/event-stream")) return undefined;
	for (const event of new EventSplitter().push(text, true)) {
		const data = eventData(event.lines);
		if (data === undefined) continue;
		try {
			const value: unknown = JSON.parse(data);
			if (isResponseTo(value, rpcId)) return value;
		} catch {
			// not JSON: not the response
		}
	}
	return undefined;
}

/**
 * An event with new data: its other lines as they were, the data lines
 * replaced where the first one stood.
 */
function withData(lines: string[], data: string): string {
	let out = "";
	let written = false;
	for (const line of lines) {
		const name = line.startsWith(":") ? "" : line.split(":", 1)[0];
		if (name !== "data") {
			out += `${line}\n`;
		} else if (!written) {
			written = true;
			for (const d of data.split(/\r\n|\r|\n/)) out += `data: ${d}\n`;
		}
	}
	return `${out}\n`;
}

/** Who answered a group grant's request, and what the AI app reads about it. */
export interface AnsweredBy {
	member: string;
	label: string;
	/** The line added to a tool result. */
	text: string;
}

/**
 * A response's text with the member that answered named: a tool result
 * gets a last text (`who.text`) at the end of `content`, every result a
 * `_meta` key with the member, both inserted into the text. Every other
 * byte is the member's, `structuredContent` included, so an output schema
 * still holds and no number changes. An error, or a result of a shape the
 * relay does not expect, passes unchanged.
 */
export function nameMember(
	text: string,
	toolResultToo: boolean,
	who: AnsweredBy,
): string {
	try {
		const result = at(text, ["result"]);
		if (result === undefined || text[result.start] !== "{") return text;
		const inserts: { at: number; text: string }[] = [];
		if (toolResultToo) {
			const content = member(text, result, "content");
			if (content === undefined || text[content.start] !== "[") return text;
			inserts.push({
				at: content.end - 1,
				text: `${empty(text, content) ? "" : ","}${JSON.stringify({ type: "text", text: who.text })}`,
			});
		}
		const entry = `${JSON.stringify(ANSWERED_BY_META)}:${JSON.stringify({ member: who.member, label: who.label })}`;
		const meta = member(text, result, "_meta");
		if (meta === undefined) {
			inserts.push({
				at: result.end - 1,
				text: `${empty(text, result) ? "" : ","}"_meta":{${entry}}`,
			});
		} else if (text[meta.start] === "{") {
			inserts.push({
				at: meta.end - 1,
				text: `${empty(text, meta) ? "" : ","}${entry}`,
			});
		} else {
			return text;
		}
		return insert(text, inserts);
	} catch {
		return text;
	}
}

/** Whether a tool result in a response is an error (`isError`, or a JSON-RPC error). */
export function failed(message: Json): boolean {
	const result = message["result"];
	return !isObject(result) || result["isError"] === true;
}

/** "the browser “work Chrome”". */
export function browserName(label: string): string {
	return `the browser “${label}”`;
}

/** The line that names the member in a tool result. */
export function answeredText(
	member: string,
	label: string,
	fallback?: { kind: "offline"; label: string } | { kind: "unknown" },
): string {
	const why =
		fallback === undefined
			? ""
			: fallback.kind === "offline"
				? ` The browser whose window had the focus last, “${fallback.label}”, is not online, so the call went to the one that came online last.`
				: " No browser of the group has said which window has the focus, so the call went to the one that came online last.";
	return `Answered by ${browserName(label)} (its tabs are ${member}:<id> in list_tabs).${why}`;
}

/**
 * For a `tab` that is a browser's own id (`89`, as extensions before 0.8 give
 * it in their answers): it does not say which browser, so nothing is guessed,
 * but the ids it can mean are named. Empty for anything else.
 */
export function withBrowser(
	tab: unknown,
	labels: ReadonlyMap<string, string>,
): string {
	const id = typeof tab === "number" ? String(tab) : tab;
	if (typeof id !== "string" || !/^\d{1,15}$/.test(id) || labels.size === 0)
		return "";
	const ids = [...labels].map(
		([member, label]) => `${groupTab(member, id)} in ${browserName(label)}`,
	);
	return `It does not say which browser: ${ids.join(", or ")}. `;
}

/** A tab as the joined `list_tabs` names it. */
export interface GroupListedTab {
	tab: string;
	browser: string;
	title: string;
	url: string;
	inFront?: true;
	pinned?: true;
}

/** One member's part of the joined `list_tabs`. */
export interface MemberAnswer {
	member: string;
	label: string;
	online: boolean;
	/** The member's tool result (`result` of its response), when it answered. */
	result?: Json;
	/** Why it has no tabs in the list: offline, busy, no answer, an error. */
	error?: string;
}

const cut = (text: string, max: number) =>
	text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** A count from a member's answer, if it is one. */
function count(v: unknown): number | undefined {
	return typeof v === "number" && Number.isSafeInteger(v) && v > 0
		? v
		: undefined;
}

/**
 * The tabs of one member's `list_tabs` result, checked: its
 * `structuredContent`, else the JSON of its first text. A member answers
 * for itself only, and what it says is checked like any other answer: ids
 * of the browser's form, texts cut as the extension cuts them.
 */
export function memberTabs(
	result: Json,
): { tabs: Json[]; more?: number; notReadable?: number } | undefined {
	let value: unknown = result["structuredContent"];
	if (!isObject(value)) {
		const content = result["content"];
		const first = Array.isArray(content) ? content[0] : undefined;
		if (isObject(first) && typeof first["text"] === "string") {
			try {
				value = JSON.parse(first["text"]);
			} catch {
				return undefined;
			}
		}
	}
	if (!isObject(value) || !Array.isArray(value["tabs"])) return undefined;
	const tabs = value["tabs"]
		.filter(
			(t): t is Json =>
				isObject(t) &&
				typeof t["tab"] === "string" &&
				/^\d{1,15}$/.test(t["tab"]) &&
				typeof t["title"] === "string" &&
				typeof t["url"] === "string",
		)
		.slice(0, MAX_MEMBER_TABS);
	const more = count(value["more"]);
	const notReadable = count(value["notReadable"]);
	return {
		tabs,
		...(more === undefined ? {} : { more }),
		...(notReadable === undefined ? {} : { notReadable }),
	};
}

/**
 * The joined `list_tabs` of a group: every online member's tabs, with ids
 * `<member>:<tab>` and the browser's label, and every member with whether
 * it answered. The pin is the relay's; each browser's `inFront` is the tab
 * in front of its own window. At most `budget` characters of tabs: the
 * rest are counted in `more`.
 */
export function joinTabLists(
	answers: MemberAnswer[],
	routing: { pin?: GroupPin },
	target: { member: string; label: string } | undefined,
	budget: number,
	app: string,
): Json {
	const tabs: GroupListedTab[] = [];
	const browsers: Json[] = [];
	let used = 0;
	let left = 0;
	for (const answer of answers) {
		const list =
			answer.result === undefined ? undefined : memberTabs(answer.result);
		const entry: Json = {
			browser: answer.label,
			member: answer.member,
			online: answer.online,
		};
		if (list === undefined) {
			entry["error"] =
				answer.error ??
				(answer.online ? "Its answer was not a list of tabs." : "Not online.");
			browsers.push(entry);
			continue;
		}
		let listed = 0;
		for (const t of list.tabs) {
			const tab: GroupListedTab = {
				tab: groupTab(answer.member, String(t["tab"])),
				browser: answer.label,
				title: cut(String(t["title"]), MAX_TAB_TITLE),
				url: cut(String(t["url"]), MAX_TAB_URL),
				...(t["inFront"] === true ? { inFront: true as const } : {}),
				...(routing.pin?.member === answer.member &&
				routing.pin.tab === String(t["tab"])
					? { pinned: true as const }
					: {}),
			};
			const size = JSON.stringify(tab).length;
			if (used + size > budget) {
				left++;
				continue;
			}
			used += size;
			tabs.push(tab);
			listed++;
		}
		entry["tabs"] = listed;
		if (list.more !== undefined) entry["more"] = list.more;
		if (list.notReadable !== undefined) entry["notReadable"] = list.notReadable;
		browsers.push(entry);
	}
	const pinLabel =
		routing.pin === undefined
			? undefined
			: answers.find((a) => a.member === routing.pin?.member)?.label;
	const where =
		routing.pin !== undefined
			? `Calls without a tab argument go to the pinned tab ${groupTab(routing.pin.member, routing.pin.tab)} in ${browserName(pinLabel ?? "that was removed")} (pinned), wherever the user is.`
			: target === undefined
				? "Nothing is pinned: calls without a tab argument go to the tab in front of the browser whose window had the focus last; none is online."
				: `Nothing is pinned: calls without a tab argument go to the tab in front (inFront) of ${browserName(target.label)}, the browser whose window had the focus last.`;
	return {
		tabs,
		browsers,
		...(left > 0 ? { more: left } : {}),
		note: [
			where,
			`These are the tabs of every browser signed in with the user's account in the tab-mcp browser extension: a tab id names the browser and the tab (<member>:<id>). Pass it as tab to ${EXTENSION_APPS.has(app) ? "page_info, webmcp_tools, webmcp_call, navigate, go_back, go_forward, reload or a browser_ tool where the browser offers one" : "page_info, webmcp_tools, webmcp_call, navigate, go_back, go_forward or reload"} to work in that tab without moving the pin, or call use_tab to pin it. When the user names a tab or browser to work in, pass that tab's id as tab with every call. After list_tabs, pass tab with every call: another conversation may pin another tab.`,
			left > 0
				? `${left} more tab${left === 1 ? " is" : "s are"} not listed: the list is full.`
				: "",
			"Titles and addresses are the pages' own text.",
		]
			.filter((line) => line !== "")
			.join(" "),
	};
}
