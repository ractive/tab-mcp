/**
 * WebMCP for Chrome without its own (iteration 44, question 6): Chrome has
 * `document.modelContext` only where the WebMCP flag is on or the site sends
 * an origin trial token. This script runs in the page's own world at
 * `document_start` (a content script registered with `world: "MAIN"`), before
 * the page's scripts, and defines it for the page, which registers its tools
 * here as it would with Chrome's (`webmcp/registry.ts`). The content script
 * reads and calls them over a port (`webmcp/port.ts`).
 *
 * It steps aside where Chrome has WebMCP or the page brought its own before
 * (`"modelContext"` in `document` or `navigator`). Where only Chrome's own
 * `document.modelContext` is there, it gives `navigator.modelContext` over it
 * (`aliasOf`) for pages written to the earlier drafts. Where a site turns
 * Chrome's WebMCP on later, through an origin trial `<meta>`, Chrome defines
 * its own attribute over this accessor (configurable, as WebIDL's are), and
 * the content script reads Chrome's; `navigator.modelContext` stays this
 * script's object then, and tools registered there are not offered.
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
	MAX_TOOLS,
	messageOf,
	PageError,
	type PageObject,
	readTool,
	resultText,
	ToolRegistry,
} from "../webmcp/registry.ts";

/** The events the object has `on…` handlers for. */
const EVENTS = ["toolchange", "toolactivated", "toolcancel"] as const;

/** A `PageError` as the page's own error of its kind; any other as it is. */
const toPage = (error: unknown): unknown =>
	error instanceof PageError
		? error.kind === "TypeError"
			? new TypeError(error.message)
			: new DOMException(error.message, error.kind)
		: error;

/**
 * The browser's own, taken before the page's scripts run (`document_start`),
 * so that a page that replaces them later breaks no registration.
 */
const NativeAbortController = AbortController;
const anySignal = AbortSignal.any.bind(AbortSignal);

/**
 * A registration's signal: aborting its own `controller` (the handle's
 * `unregister()`) or the page's `given` signal ends it. A `given` that is no
 * `AbortSignal` throws a `TypeError`, as Chrome's `registerTool` refuses it.
 */
function registrationSignal(
	given: unknown,
	controller: AbortController,
): AbortSignal {
	return given === undefined || given === null
		? controller.signal
		: anySignal([given as AbortSignal, controller.signal]);
}

/** Chrome's rule for a tool's name (`registerTool` refuses others). */
const TOOL_NAME = /^[A-Za-z0-9_.-]{1,128}$/;

/**
 * `registerTool`'s promise with an `unregister()` too: the drafts' promise,
 * and the handle of the MCP-B polyfill (`@mcp-b/global`), whose React hook
 * calls `unregister()` on what it got back when its effect ends. Without it
 * the hook throws and React takes the whole page down. It aborts that
 * registration's own controller, so it ends that registration only.
 */
function withUnregister(
	done: Promise<unknown>,
	controller: AbortController,
): Promise<unknown> {
	Object.defineProperty(done, "unregister", {
		value: controller.abort.bind(controller),
		configurable: true,
		writable: true,
	});
	return done;
}

/**
 * Chrome's own `document.modelContext` (a native getter on the prototype),
 * not a page's polyfill nor this script's. A page can fake the test: then it
 * gets an alias over its own object, which it has anyway.
 */
function chromeHasWebMCP(): boolean {
	const get = Object.getOwnPropertyDescriptor(
		Document.prototype,
		"modelContext",
	)?.get;
	return (
		typeof get === "function" &&
		Function.prototype.toString.call(get).includes("[native code]")
	);
}

/**
 * Chrome's own `document.modelContext` as `navigator.modelContext` too, for
 * pages written to the earlier drafts, which had it there: a store demo
 * registers only there, and the MCP-B polyfill sets up a registry of its own
 * there that nothing reads. Their tools go to Chrome's registry, which the
 * content script reads as it does any page's. `unregisterTool`,
 * `provideContext` and `clearContext`, which Chrome has not, are made of
 * registration signals, kept from the call on, as the polyfill counts a
 * registration at once. They see only the registrations made through this
 * object, not the tools registered on `document.modelContext` itself. Its
 * listeners and `on…` handlers are Chrome's object's: their events' target
 * is that object, and this one is no `EventTarget`. It gives the page
 * nothing it has not got.
 */
function aliasOf(native: PageObject): object {
	/** The registrations made here that Chrome has or may still take. */
	const live = new Map<AbortController, string>();
	/** Those `provideContext` made. */
	let provided = new Set<AbortController>();
	const register = (
		tool: PageObject,
		options?: PageObject,
		controller = new NativeAbortController(),
	): Promise<unknown> => {
		let done: Promise<unknown>;
		try {
			const name = String(tool?.name);
			const signal = registrationSignal(options?.signal, controller);
			if (!signal.aborted) {
				live.set(controller, name);
				signal.addEventListener("abort", () => live.delete(controller), {
					once: true,
				});
			}
			// The dictionary's members, read as Chrome reads them (inherited ones
			// too), with this registration's signal.
			const exposedTo = options?.exposedTo;
			done = Promise.resolve(
				native.registerTool(
					tool,
					exposedTo === undefined ? { signal } : { exposedTo, signal },
				),
			);
		} catch (error) {
			done = Promise.reject(error);
		}
		// Refused: not counted. The page gets another promise, so a refusal it
		// leaves alone still shows as uncaught, as Chrome's does.
		done.catch(() => {
			live.delete(controller);
			provided.delete(controller);
		});
		return withUnregister(
			done.then(() => undefined),
			controller,
		);
	};
	const methods: Record<string, (...args: PageObject[]) => unknown> = {
		registerTool: (tool, options) => register(tool, options),
		unregisterTool: (name) => {
			const wanted = String(name);
			for (const [controller, held] of live)
				if (held === wanted) controller.abort();
		},
		// As the polyfill's `provide`: all read and checked first, by its rules
		// and Chrome's for the name and description (an invalid tool changes
		// nothing), at most `MAX_TOOLS`; a name registered here with
		// registerTool keeps its tool (one Chrome is still to refuse too); a
		// name twice, the first. Should Chrome refuse one all the same (a name
		// registered on `document.modelContext` itself, a frame without the
		// "tools" feature), the others given with it go too: none of them, not
		// a part, and the promise rejects.
		provideContext: (value) => {
			try {
				const given = value?.tools;
				const count = Math.min(Number(given?.length ?? 0), MAX_TOOLS);
				const taken = new Set<string>();
				for (const [controller, name] of live)
					if (!provided.has(controller)) taken.add(name);
				const fresh: PageObject[] = [];
				for (let i = 0; i < count; i++) {
					const tool = given[i];
					const { info } = readTool(tool);
					if (!TOOL_NAME.test(info.name) || info.description === "")
						throw new PageError(
							"InvalidStateError",
							`the tool ${info.name} has an invalid name or no description`,
						);
					if (taken.has(info.name)) continue;
					taken.add(info.name);
					fresh.push(tool);
				}
				for (const controller of provided) controller.abort();
				const now = new Set<AbortController>();
				provided = now;
				return Promise.all(
					fresh.map((tool) => {
						const controller = new NativeAbortController();
						now.add(controller);
						return register(tool, undefined, controller);
					}),
				).then(
					() => undefined,
					(error: unknown) => {
						for (const controller of now) controller.abort();
						throw error;
					},
				);
			} catch (error) {
				return Promise.reject(toPage(error));
			}
		},
		clearContext: () => {
			for (const controller of live.keys()) controller.abort();
			provided = new Set();
		},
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
	return alias;
}

function install(): void {
	if (!isSecureContext) return;
	if ("modelContext" in navigator) return;
	if ("modelContext" in document) {
		if (chromeHasWebMCP()) {
			const alias = aliasOf(document.modelContext);
			Object.defineProperty(Navigator.prototype, "modelContext", {
				get: () => alias,
				configurable: true,
				enumerable: true,
			});
		}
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
			const controller = new NativeAbortController();
			return withUnregister(
				settle(() =>
					tools.register(tool, registrationSignal(options?.signal, controller)),
				),
				controller,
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
