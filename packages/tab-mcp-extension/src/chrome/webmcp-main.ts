/**
 * WebMCP for Chrome without its own (iteration 44, question 6): Chrome has
 * `document.modelContext` only where the WebMCP flag is on or the site sends
 * an origin trial token. This script runs in the page's own world at
 * `document_start` (a content script registered with `world: "MAIN"`), before
 * the page's scripts, and defines it for the page, which registers its tools
 * here as it would with Chrome's (`webmcp/registry.ts`). The content script
 * reads and calls them over a port (`webmcp/port.ts`).
 *
 * It steps aside where the page brought its own before (`"modelContext" in
 * navigator`), and where Chrome has WebMCP (`"modelContext" in document`),
 * then giving `navigator.modelContext` over Chrome's object only
 * (`aliasNavigator`). Where a site turns Chrome's WebMCP on later,
 * through an origin trial `<meta>`, Chrome defines its own attribute over this
 * accessor (configurable, as WebIDL's are), and the content script reads
 * Chrome's.
 *
 * It shares the page's world: the page can see, change or replace it. That
 * harms only the page's own tools; nothing here has the extension's powers.
 *
 * Without host access the worker puts it in late, once a click on the icon
 * gave the tab and AI access is on (`giveWebMCP` in `tabs.ts`, DEC-223):
 * then it says so with `WEBMCP_EVENT` on `document`, so that the client
 * library, which looked for WebMCP as the page loaded, looks again.
 */

import { WEBMCP_EVENT } from "@ractive-ch/tab-mcp-client/extension";
import { CONNECT, type PortMessage, type PortRequest } from "../webmcp/port.ts";
import {
	messageOf,
	PageError,
	type PageObject,
	resultText,
	type SignalLike,
	ToolRegistry,
} from "../webmcp/registry.ts";

/** The events the object has `on…` handlers for. */
const EVENTS = ["toolchange", "toolactivated", "toolcancel"] as const;

/**
 * `registerTool`'s promise with an `unregister()` too: the drafts' promise,
 * and the handle of the MCP-B polyfill (`@mcp-b/global`), whose React hook
 * calls `unregister()` on what it got back when its effect ends. Without it
 * the hook throws and React takes the whole page down.
 */
function withUnregister(
	done: Promise<unknown>,
	unregister: () => void,
): Promise<unknown> {
	Object.defineProperty(done, "unregister", {
		value: unregister,
		configurable: true,
		writable: true,
	});
	return done;
}

/**
 * Chrome's own `document.modelContext` as `navigator.modelContext` too, for
 * pages written to the earlier drafts, which had it there: the store demo
 * registers only there, and the MCP-B polyfill sets up a registry of its own
 * there that nothing reads. Its tools go to Chrome's registry, which the
 * content script reads as it does any page's; `unregisterTool`,
 * `provideContext` and `clearContext`, which Chrome has not, are made of
 * registration signals. It gives the page nothing it has not got.
 */
function aliasNavigator(native: PageObject): void {
	/** This object's registrations that Chrome took, by name. */
	const own = new Map<string, AbortController>();
	let provided: AbortController[] = [];
	const register = (
		tool: PageObject,
		options?: PageObject,
		controller = new AbortController(),
	): Promise<unknown> => {
		const name = String(tool?.name);
		const given = options?.signal;
		const signal =
			given instanceof AbortSignal
				? AbortSignal.any([given, controller.signal])
				: controller.signal;
		let done: Promise<unknown>;
		try {
			done = Promise.resolve(native.registerTool(tool, { ...options, signal }));
		} catch (error) {
			done = Promise.reject(error);
		}
		done.then(
			() => {
				if (signal.aborted) return;
				own.set(name, controller);
				signal.addEventListener("abort", () => {
					if (own.get(name) === controller) own.delete(name);
				});
			},
			() => {},
		);
		return withUnregister(done, () => controller.abort());
	};
	const unregister = (name: unknown) => own.get(String(name))?.abort();
	const clear = () => {
		for (const controller of own.values()) controller.abort();
		provided = [];
	};
	const methods: Record<string, (...args: PageObject[]) => unknown> = {
		registerTool: (tool, options) => register(tool, options),
		unregisterTool: unregister,
		provideContext: (value) => {
			for (const controller of provided) controller.abort();
			const list: PageObject[] = Array.from(value?.tools ?? []);
			provided = list.map(() => new AbortController());
			return Promise.all(
				list.map((tool, i) => register(tool, undefined, provided[i])),
			).then(() => undefined);
		},
		clearContext: clear,
		getTools: (...args) => native.getTools(...args),
		executeTool: (...args) => native.executeTool(...args),
		addEventListener: (...args) => native.addEventListener(...args),
		removeEventListener: (...args) => native.removeEventListener(...args),
		dispatchEvent: (event) => native.dispatchEvent(event),
	};
	const alias = {};
	for (const [name, method] of Object.entries(methods))
		Object.defineProperty(alias, name, {
			value: method,
			configurable: true,
			writable: true,
		});
	for (const type of EVENTS)
		Object.defineProperty(alias, `on${type}`, {
			get: () => native[`on${type}`],
			set: (value: unknown) => {
				native[`on${type}`] = value;
			},
			configurable: true,
			enumerable: true,
		});
	Object.defineProperty(Navigator.prototype, "modelContext", {
		get: () => alias,
		configurable: true,
		enumerable: true,
	});
}

function install(): void {
	if (!isSecureContext) return;
	if ("modelContext" in navigator) return;
	if ("modelContext" in document) {
		aliasNavigator(document.modelContext);
		return;
	}
	const context = new EventTarget();
	const ports = new Set<MessagePort>();
	const send = (port: MessagePort, message: PortMessage) => {
		try {
			port.postMessage(message);
		} catch {
			// A result that cannot be cloned is sent as an error by the caller.
		}
	};
	const tools = new ToolRegistry(() => {
		context.dispatchEvent(new Event("toolchange"));
		for (const port of ports) send(port, { type: "changed" });
	});

	const toPage = (error: unknown): unknown =>
		error instanceof PageError
			? error.kind === "TypeError"
				? new TypeError(error.message)
				: new DOMException(error.message, error.kind)
			: error;
	/** `work` now, its outcome as a promise (a registration counts at once). */
	const settle = <T>(work: () => T | Promise<T>): Promise<T> => {
		try {
			return Promise.resolve(work()).catch((error: unknown) =>
				Promise.reject(toPage(error)),
			);
		} catch (error) {
			return Promise.reject(toPage(error));
		}
	};

	/** Run a tool: the page's `execute` with `input` and a signal. */
	const run = async (
		name: string,
		input: unknown,
		signal?: AbortSignal,
	): Promise<string | null> => {
		const entry = tools.get(name);
		if (entry === undefined) throw new Error(`no tool named ${name}`);
		signal?.throwIfAborted();
		const controller = new AbortController();
		let onAbort: (() => void) | undefined;
		const aborted = new Promise<never>((_, reject) => {
			onAbort = () => {
				controller.abort();
				reject(new DOMException("The call was cancelled", "AbortError"));
			};
			signal?.addEventListener("abort", onAbort, { once: true });
		});
		try {
			const value: unknown = await Promise.race([
				Promise.resolve(
					entry.execute.call(entry.tool, input ?? {}, {
						signal: controller.signal,
					}),
				),
				aborted,
			]);
			return resultText(value);
		} finally {
			if (onAbort) signal?.removeEventListener("abort", onAbort);
		}
	};

	const methods: Record<string, (...args: PageObject[]) => unknown> = {
		registerTool: (tool, options) => {
			let name: string | undefined;
			return withUnregister(
				settle(() => {
					name = tools.register(
						tool,
						options?.signal as SignalLike | undefined,
					);
				}),
				() => {
					if (name !== undefined) tools.drop(name, tool);
				},
			);
		},
		unregisterTool: (name) => tools.unregister(String(name)),
		getTools: () => settle(() => tools.list()),
		executeTool: (tool, input, options) =>
			settle(() =>
				run(String(tool?.name ?? ""), input, options?.signal ?? undefined),
			),
		provideContext: (value) => settle(() => tools.provide(value?.tools)),
		clearContext: () => tools.clear(),
	};
	for (const [name, method] of Object.entries(methods))
		Object.defineProperty(context, name, {
			value: method,
			configurable: true,
			writable: true,
		});
	for (const type of EVENTS) {
		let handler: PageObject = null;
		context.addEventListener(type, (event) => {
			if (typeof handler === "function") {
				try {
					handler.call(context, event);
				} catch {
					// The page's handler threw: its own affair.
				}
			}
		});
		Object.defineProperty(context, `on${type}`, {
			get: () => handler,
			set: (value: unknown) => {
				handler = typeof value === "function" ? value : null;
			},
			configurable: true,
			enumerable: true,
		});
	}
	for (const proto of [Document.prototype, Navigator.prototype])
		Object.defineProperty(proto, "modelContext", {
			get: () => context,
			configurable: true,
			enumerable: true,
		});

	// A content script's port: the calls it makes, each with its id.
	const answer = async (
		port: MessagePort,
		calls: Map<number, AbortController>,
		request: PortRequest,
	) => {
		if (request?.type === "list") {
			send(port, { type: "tools", id: request.id, tools: tools.list() });
		} else if (request?.type === "call") {
			const controller = new AbortController();
			calls.set(request.id, controller);
			try {
				const text = await run(request.name, request.input, controller.signal);
				send(port, { type: "result", id: request.id, ok: true, text });
			} catch (error) {
				send(port, {
					type: "result",
					id: request.id,
					ok: false,
					error: messageOf(error),
					aborted: controller.signal.aborted,
				});
			} finally {
				calls.delete(request.id);
			}
		} else if (request?.type === "cancel") {
			calls.get(request.id)?.abort();
		}
	};
	window.addEventListener("message", (event) => {
		if (
			event.source !== window ||
			(event.data as { type?: unknown } | null)?.type !== CONNECT ||
			event.ports.length !== 1
		)
			return;
		const port = event.ports[0] as MessagePort;
		ports.add(port);
		const calls = new Map<number, AbortController>();
		port.onmessage = (message) =>
			void answer(port, calls, message.data as PortRequest);
		send(port, { type: "hello" });
	});
	// A client library that looked for WebMCP before (this script came late)
	// looks again (DEC-223). At `document_start` no page script listens yet.
	document.dispatchEvent(new Event(WEBMCP_EVENT));
}

install();
