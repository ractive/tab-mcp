import type { Exchange, RpcId } from "../exchange.ts";
import { sseEvent } from "../exchange.ts";
import type { TabSession } from "../session.ts";
import { EventSplitter, eventData } from "./route.ts";

/**
 * A group grant's `subscriptions/listen` (DEC-250): which browser answers
 * `tools/list` changes (its window had the focus last, a pin, one went
 * offline), so the relay holds the AI app's stream itself and keeps one of
 * its own on the browser that answers now. When another one does, the AI app
 * hears `notifications/tools/list_changed`, once that browser's stream is
 * open, so that no change of its tools falls between the two.
 */

/** A browser that did not take the stream in this long: the AI app hears of the change all the same. */
export const ACK_WAIT_MS = 5_000;
/** The stream on the browser that answers ended or was refused: tried again after this, twice as long each time. */
export const RETRY_MS = 5_000;
const MAX_RETRY_MS = 300_000;
/** A stream that lasted this long was no failed try: the next one waits `RETRY_MS` again. */
export const STEADY_MS = 60_000;
/**
 * The largest listen request the relay follows: it keeps the request for as
 * long as the stream, to send it to the next browser. One with only the
 * wanted notifications is a few hundred bytes.
 */
export const MAX_FOLLOWED_BODY_BYTES = 16_384;

const ACKNOWLEDGED = "notifications/subscriptions/acknowledged";
const SUBSCRIPTION_META = "io.modelcontextprotocol/subscriptionId";

/** Whether a listen request asks for the tool list's changes: the relay follows only such a one. */
export function wantsToolChanges(body: Record<string, unknown>): boolean {
	const params = body["params"];
	const wanted = isObject(params) ? params["notifications"] : undefined;
	return isObject(wanted) && wanted["toolsListChanged"] === true;
}

/** What following needs from the relay. */
export interface FollowHost {
	/** The browser of the group that answers now, if one is online; `on` has the stream. */
	target(group: string, on: TabSession | undefined): TabSession | undefined;
	/** The AI app's request sent to this browser, or `undefined` if it has no room. */
	open(session: TabSession): Exchange | undefined;
	/** Whether the grant still exists; `undefined` if the store cannot say. */
	granted(group: string): Promise<boolean | undefined>;
	/** The grant is gone: end the AI app's stream. */
	refuse(client: Exchange): void;
	/** At most this much of one event is held. */
	readonly maxEventBytes: number;
}

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json =>
	typeof v === "object" && v !== null && !Array.isArray(v);

/** The stream on one browser. */
interface Upstream {
	readonly session: TabSession;
	readonly exchange: Exchange;
	acknowledged: boolean;
}

export class FollowedListen {
	readonly grantId: string;
	/** Its group; a merge (DEC-239) moves it to the address's. */
	group: string;
	/** The AI app's stream. */
	readonly client: Exchange;
	readonly #rpcId: RpcId;
	readonly #host: FollowHost;
	/** The browser whose stream is open or on its way. */
	#session: TabSession | undefined;
	#upstream: Upstream | undefined;
	/** The AI app heard the browser's acknowledgement: from now on the stream is the relay's. */
	#acknowledged = false;
	/** The AI app has yet to hear that another browser answers. */
	#untold = false;
	#ackTimer: Timer | undefined;
	#retryTimer: Timer | undefined;
	#steadyTimer: Timer | undefined;
	#retryMs = RETRY_MS;

	/**
	 * Take over the stream a browser began to answer `first` with; `client`
	 * is the AI app's, not started yet.
	 */
	constructor(
		ids: {
			grantId: string;
			group: string;
			rpcId: RpcId;
			/** The member whose tools the AI app listed last, if the relay knows. */
			listedBy: string | undefined;
		},
		client: Exchange,
		first: { session: TabSession; exchange: Exchange; response: Response },
		host: FollowHost,
	) {
		this.grantId = ids.grantId;
		this.group = ids.group;
		this.#rpcId = ids.rpcId;
		this.client = client;
		this.#host = host;
		this.#session = first.session;
		// Another browser answers since its list: it hears of that first.
		this.#untold =
			ids.listedBy !== undefined &&
			ids.listedBy !== first.session.member?.memberId;
		this.#upstream = {
			session: first.session,
			exchange: first.exchange,
			acknowledged: false,
		};
		client.onStart({
			type: "http.response.start",
			id: client.id,
			status: 200,
			headers: { "content-type": "text/event-stream" },
		});
		void this.#read(this.#upstream, first.response);
	}

	/** This browser has a stream of it, which counts there. */
	on(session: TabSession): boolean {
		return this.#upstream?.session === session;
	}

	/** Who answers may have changed: follow. */
	check(): void {
		// Until the first browser acknowledged it, the answer is that browser's.
		if (this.client.done || !this.#acknowledged) return;
		const target = this.#host.target(this.group, this.#session);
		if (target === this.#session) return;
		this.#drop();
		this.#retryMs = RETRY_MS;
		this.#session = target;
		// None online: nobody could list the tools. It hears of the next one.
		if (target === undefined) return;
		this.#untold = true;
		void this.#open(target);
	}

	/** The AI app's stream ended (`Exchange`'s `onDone` or `cancel`): so does the browser's. */
	ended(): void {
		this.#drop();
		this.#session = undefined;
	}

	#drop(): void {
		clearTimeout(this.#ackTimer);
		clearTimeout(this.#retryTimer);
		clearTimeout(this.#steadyTimer);
		const upstream = this.#upstream;
		this.#upstream = undefined;
		upstream?.exchange.clientClosed();
	}

	async #open(session: TabSession): Promise<void> {
		// It may outlast its token and a revocation on another instance: the
		// grant is looked up before another browser gets it.
		let group: string;
		let granted: boolean | undefined;
		do {
			group = this.group;
			granted = await this.#host.granted(group);
			if (this.client.done || this.#session !== session) return;
			// A merge moved it meanwhile: the grant is in the other group.
		} while (granted === false && this.group !== group);
		if (granted === false) {
			this.#host.refuse(this.client);
			return;
		}
		const exchange =
			granted === undefined ? undefined : this.#host.open(session);
		if (exchange === undefined) {
			this.#lost();
			return;
		}
		const upstream = { session, exchange, acknowledged: false };
		this.#upstream = upstream;
		this.#ackTimer = setTimeout(() => this.#tell(), ACK_WAIT_MS);
		const response = await exchange.response;
		if (this.#upstream === upstream) await this.#read(upstream, response);
	}

	async #read(upstream: Upstream, response: Response): Promise<void> {
		const type = response.headers.get("content-type") ?? "";
		if (
			response.body !== null &&
			type.toLowerCase().startsWith("text/event-stream")
		) {
			const splitter = new EventSplitter();
			const decoder = new TextDecoder();
			const reader = response.body.getReader();
			try {
				let held = 0;
				while (this.#upstream === upstream) {
					const { value, done } = await reader.read();
					if (done) break;
					const events = splitter.push(decoder.decode(value, { stream: true }));
					held = events.length > 0 ? value.length : held + value.length;
					for (const event of events) this.#event(upstream, event);
					if (held > this.#host.maxEventBytes) break;
				}
			} catch {
				// Broken off: as ended.
			}
		}
		if (this.#upstream !== upstream) return;
		if (this.#acknowledged) this.#lost();
		else this.client.onEnd();
	}

	#event(upstream: Upstream, event: { raw: string; lines: string[] }): void {
		if (this.#upstream !== upstream) return;
		// Comments are the relay's keep-alives: the AI app's stream has its own.
		const data = eventData(event.lines);
		if (data === undefined) return;
		let message: unknown;
		try {
			message = JSON.parse(data);
		} catch {
			return;
		}
		if (!isObject(message)) return;
		if (message["method"] === ACKNOWLEDGED) {
			if (upstream.acknowledged) return;
			upstream.acknowledged = true;
			clearTimeout(this.#ackTimer);
			this.#steadyTimer = setTimeout(() => {
				this.#retryMs = RETRY_MS;
			}, STEADY_MS);
			if (this.#acknowledged) {
				// Another browser's, or the same one's after a gap.
				this.#untold = true;
				this.#tell();
				return;
			}
			this.#acknowledged = true;
			this.client.onChunk(event.raw);
			// Another one may answer since the request was sent.
			this.check();
			if (this.#upstream === upstream) this.#tell();
			return;
		}
		// The browser's answer ends its own stream. Before the first
		// acknowledgement it is the AI app's answer too (a refusal, say).
		if (!("method" in message) && this.#acknowledged) {
			this.#lost();
			return;
		}
		if (this.#acknowledged && !upstream.acknowledged) return;
		this.client.onChunk(event.raw);
	}

	/** The browser that answers has no stream of it: the AI app hears of it, and it is tried again. */
	#lost(): void {
		this.#drop();
		this.#tell();
		if (this.client.done) return;
		const session = this.#session;
		if (session === undefined) return;
		this.#retryTimer = setTimeout(() => {
			if (this.#session === session) void this.#open(session);
		}, this.#retryMs);
		this.#retryMs = Math.min(this.#retryMs * 2, MAX_RETRY_MS);
	}

	/** Tell the AI app, once per change, that the tool list is another one. */
	#tell(): void {
		if (!this.#untold) return;
		this.#untold = false;
		this.client.onChunk(
			sseEvent(
				JSON.stringify({
					jsonrpc: "2.0",
					method: "notifications/tools/list_changed",
					params: { _meta: { [SUBSCRIPTION_META]: this.#rpcId } },
				}),
			),
		);
	}
}
