/**
 * Settings > Auto-connect (iteration 55): an organisation's AI app (its
 * Claude, its ChatGPT) reaches all the browsers signed in with the user's
 * e-mail address without the pairing page, once one of them allows that
 * organisation. Shown while signed in on a relay that offers it: what it
 * is, which account it works for, the organisations allowed (each with
 * Remove), "Add organisation" (the Issuer URL the organisation's admin
 * gives its members, named by its kind and shown whole before "Allow"),
 * and the relay's own offers, each with "Allow". The relay checks an
 * organisation before it keeps it, which can take some 15 seconds: shown
 * as under way. A sign-in of before groups were e-mail addresses, or a
 * group none of whose browsers signed in during the last 30 days, is asked
 * to sign in again instead.
 *
 * "Allow" grants something: it takes no click for a moment after it came
 * or moved (ES 5), as the sign-in's buttons; the panel's `arm()` calls
 * `arm` here. Remove asks with a second click, as an AI app's Disconnect.
 * The worker does the rest (`worker/signin.ts`).
 */

import type { PanelCommand, PanelState, SignInView } from "../protocol.ts";
import type { AutoConnectView } from "../worker/signin.ts";
import { confirms } from "./card.ts";
import { change, NOWHERE, type Place } from "./place.ts";
import { isUnavailable, setAvailable } from "./question.ts";

/** What one "…" of an example stands for: one path segment, as the relay's `*`. */
const SEGMENT = "[A-Za-z0-9_-]{1,128}";

/** Whether `issuer` has the form of `example` (an example URL with "…" for one segment). */
export function fitsExample(example: string, issuer: string): boolean {
	const pattern = example
		.split("…")
		.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
		.join(SEGMENT);
	return new RegExp(`^${pattern}$`).test(issuer);
}

/** "Claude or ChatGPT": the kinds a user may add; "AI app" without any. */
export function kindsText(view: AutoConnectView): string {
	const names = view.kinds.map((k) => k.name);
	if (names.length === 0) return "AI app";
	if (names.length === 1) return names[0] ?? "";
	return `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
}

/** The line on what auto-connect is. */
export function whatText(view: AutoConnectView): string {
	return `Your organisation's ${kindsText(view)} can reach your browsers without pairing.`;
}

/** Which account it works for, or why it does not work now. */
export function whoText(signIn: SignInView, view: AutoConnectView): string {
	if (view.blocked === "legacy")
		return "Sign in again to use auto-connect: this browser signed in before tab-mcp knew you by your e-mail address.";
	if (view.blocked === "stale")
		return "Sign in again to use auto-connect: none of your browsers signed in during the last 30 days.";
	const account = signIn.account;
	return account?.address === true
		? `Works for the ${kindsText(view)} account with the address ${account.displayName}.`
		: `Works for the ${kindsText(view)} account with the e-mail address you signed in with.`;
}

/** Under the field: what to paste. */
export function hintText(view: AutoConnectView): string {
	const examples = view.kinds.map((k) => k.example);
	const such =
		examples.length <= 1
			? (examples[0] ?? "")
			: `${examples.slice(0, -1).join(", ")} or ${examples.at(-1)}`;
	return `Paste the Issuer URL your organisation's admin gave you${such === "" ? "" : `, such as ${such}`}.`;
}

/** What the pasted address is: an operator's offer, or an organisation of one of the kinds. */
export interface IssuerChoice {
	issuer: string;
	/** The confirmation's question. */
	question: string;
	/** Where the user's account is: "Claude" (a kind), or the operator's name for its issuer. */
	where: string;
}

/**
 * The address typed or pasted, checked as the relay will (it checks again):
 * an operator's offer, exactly, or one of the kinds' form; a `/` at the end
 * of an address that fits without it is dropped. A string: why not.
 */
export function chooseIssuer(
	view: AutoConnectView,
	offered: { issuer: string; name: string }[],
	value: string,
): IssuerChoice | string {
	const typed = value.trim();
	if (typed === "") return "Paste the Issuer URL first.";
	const candidates = typed.endsWith("/")
		? [typed, typed.slice(0, -1)]
		: [typed];
	for (const issuer of candidates) {
		if (view.trusts.some((t) => t.issuer === issuer))
			return "Auto-connect from this organisation is allowed already.";
		const operator = offered.find((o) => o.issuer === issuer);
		if (operator !== undefined)
			return {
				issuer,
				question: `Allow auto-connect from ${operator.name}?`,
				where: operator.name,
			};
		const kind = view.kinds.find((k) => fitsExample(k.example, issuer));
		if (kind !== undefined)
			return {
				issuer,
				question: `Allow auto-connect from this ${kind.name} organisation?`,
				where: `that organisation's ${kind.name}`,
			};
	}
	return `This is not the address of an organisation this tab-mcp server accepts. ${hintText(view)}`;
}

/** Under the confirmation's address: what allowing it does. */
export function confirmNote(signIn: SignInView, choice: IssuerChoice): string {
	const account = signIn.account;
	const address =
		account?.address === true
			? `with your e-mail address ${account.displayName}`
			: "with your e-mail address";
	return `Your account ${address} in ${choice.where} can then reach all your browsers without pairing. Allow only an organisation you belong to.`;
}

/** The allows and removals under way, one sentence each. */
export function pendingText(view: AutoConnectView): string {
	return (view.pending ?? [])
		.map((op) => {
			if (op.adding)
				return `Checking ${op.issuer}… This can take up to 15 seconds.`;
			const name =
				view.trusts.find((t) => t.issuer === op.issuer)?.name ?? op.issuer;
			return `Stopping auto-connect from ${name}…`;
		})
		.join(" ");
}

/** Whether an allow (`adding`) or removal of `issuer` is under way. */
export function isPending(
	view: AutoConnectView | undefined,
	issuer: string,
	adding: boolean,
): boolean {
	return (
		view?.pending?.some((op) => op.issuer === issuer && op.adding === adding) ??
		false
	);
}

/** Who allowed a trust, and from where. */
function addedText(trust: AutoConnectView["trusts"][number]): string {
	if (trust.addedHere) return "allowed in this browser";
	return trust.addedByLabel === undefined
		? "allowed in a browser that is signed out"
		: `allowed in “${trust.addedByLabel}”`;
}

export interface AutoConnectElements {
	box: HTMLElement;
	what: HTMLElement;
	who: HTMLElement;
	again: HTMLElement;
	signIn: HTMLButtonElement;
	signingIn: HTMLElement;
	trusts: HTMLElement;
	trustsNote: HTMLElement;
	operator: HTMLElement;
	form: HTMLFormElement;
	field: HTMLInputElement;
	hint: HTMLElement;
	confirm: HTMLElement;
	confirmText: HTMLElement;
	confirmUrl: HTMLElement;
	confirmNote: HTMLElement;
	allow: HTMLButtonElement;
	cancel: HTMLElement;
	pending: HTMLElement;
	problem: HTMLElement;
}

const setText = (element: HTMLElement, text: string) => {
	if (element.textContent !== text) element.textContent = text;
};

/** How long an armed Remove waits for its second click. */
const ARMED_MS = 4000;

export function autoConnectPanel(
	el: AutoConnectElements,
	send: (command: PanelCommand) => void,
	options: {
		quiet: () => boolean;
		waitMs: number;
		/** A button moved: true if the user's own click moved it; the panel then waits unseen. */
		ownMove: () => boolean;
		/** Something here changed its height outside a state: the panel checks what moved. */
		resized?: () => void;
	},
) {
	let signIn: SignInView | undefined;
	let view: AutoConnectView | undefined;
	/** The address to confirm, after "Add". */
	let confirming: IssuerChoice | undefined;
	/** Why the address typed was not taken (the panel's own check). */
	let refused: string | undefined;
	/** The trusts whose Remove was clicked once. */
	const armed = new Map<
		string,
		{ at: number; timer: ReturnType<typeof setTimeout> }
	>();
	/** Until when "Allow" and "Sign in again" take no click: they came or moved. */
	let until = 0;
	let shownAs = NOWHERE;

	function redraw(): void {
		draw();
		mark(Date.now());
		options.resized?.();
	}

	function button(
		label: string,
		data: Record<string, string>,
		onClick: (b: HTMLButtonElement) => void,
		className = "small",
	): HTMLButtonElement {
		const b = document.createElement("button");
		b.type = "button";
		b.className = className;
		b.textContent = label;
		for (const [k, v] of Object.entries(data)) b.dataset[k] = v;
		b.addEventListener("click", () => onClick(b));
		return b;
	}

	function row(
		name: string,
		detail: string,
		action: HTMLElement | undefined,
	): HTMLLIElement {
		const li = document.createElement("li");
		const who = document.createElement("span");
		who.className = "app stacked";
		const title = document.createElement("span");
		title.className = "app-name";
		title.textContent = name;
		const small = document.createElement("span");
		small.className = "host issuer-url";
		small.textContent = detail;
		who.append(title, " ", small);
		li.append(who);
		if (action !== undefined) li.append(action);
		return li;
	}

	function trustRow(trust: AutoConnectView["trusts"][number]): HTMLLIElement {
		const key = trust.issuer;
		const removing = isPending(view, key, false);
		const isArmed = !removing && armed.has(key);
		const remove = button(
			removing ? "Removing…" : isArmed ? "Remove? Click again" : "Remove",
			{ trust: trust.issuer },
			() => {
				// Already on its way: the worker sends it once.
				if (isPending(view, key, false)) return;
				const was = armed.get(key);
				if (was === undefined) {
					// Asks first: its AI apps are disconnected at once.
					armed.set(key, {
						at: Date.now(),
						timer: setTimeout(() => {
							armed.delete(key);
							redraw();
						}, ARMED_MS),
					});
					redraw();
					return;
				}
				// The second click of a double click confirms nothing.
				if (!confirms(was.at, Date.now())) return;
				clearTimeout(was.timer);
				armed.delete(key);
				send({ type: "trust-remove", issuer: trust.issuer });
				redraw();
			},
		);
		remove.toggleAttribute("data-armed", isArmed);
		if (removing) remove.setAttribute("aria-disabled", "true");
		return row(
			trust.name,
			`${trust.issuer} · ${addedText(trust)}`,
			view?.blocked === "legacy" ? undefined : remove,
		);
	}

	function draw(): void {
		const v = view;
		const s = signIn;
		el.box.hidden = v === undefined || s === undefined;
		if (v === undefined || s === undefined) {
			confirming = undefined;
			refused = undefined;
			return;
		}
		setText(el.what, whatText(v));
		setText(el.who, whoText(s, v));
		// Sign in again: with the provider of this browser's sign-in.
		const again = v.blocked !== undefined && s.pending === undefined;
		el.again.hidden = !again;
		setText(
			el.signIn,
			again ? `Sign in again with ${s.account?.providerName ?? ""}` : "",
		);
		el.signingIn.hidden = v.blocked === undefined || s.pending === undefined;
		setText(
			el.signingIn,
			s.pending === undefined
				? ""
				: `Signing in with ${s.pending}… Finish it in the tab that opened.`,
		);
		const legacy = v.blocked === "legacy";
		// A keyboard user's focus stays on the same button of the same row.
		const focused =
			document.activeElement instanceof HTMLElement &&
			el.box.contains(document.activeElement)
				? (document.activeElement.dataset["trust"] ??
					document.activeElement.dataset["offer"])
				: undefined;
		for (const key of armed.keys())
			if (!v.trusts.some((t) => t.issuer === key)) {
				clearTimeout(armed.get(key)?.timer);
				armed.delete(key);
			}
		el.trusts.replaceChildren(...v.trusts.map(trustRow));
		el.trusts.hidden = v.trusts.length === 0;
		const full = v.trusts.length >= v.maxTrusts;
		el.trustsNote.hidden = legacy;
		setText(
			el.trustsNote,
			legacy
				? ""
				: v.trusts.length === 0
					? "No organisation can auto-connect yet."
					: full
						? `Your browsers allow the most organisations there can be (${v.maxTrusts}). Remove one to add another.`
						: "Removing an organisation disconnects its AI apps from all your browsers.",
		);
		const offers = legacy || full ? [] : v.operator;
		const offersShown = JSON.stringify(offers);
		if (el.operator.dataset["shown"] !== offersShown) {
			el.operator.dataset["shown"] = offersShown;
			el.operator.replaceChildren(
				...offers.map((o) =>
					row(
						o.name,
						o.issuer,
						button(
							"Allow",
							{ offer: o.issuer },
							(b) => {
								if (
									isUnavailable(b) ||
									options.quiet() ||
									isPending(view, o.issuer, true)
								)
									return;
								send({ type: "trust-add", issuer: o.issuer });
							},
							"small strong",
						),
					),
				),
			);
		}
		// One being checked says so and takes no click; the others still do.
		for (const b of el.operator.querySelectorAll<HTMLButtonElement>(
			"button[data-offer]",
		)) {
			const checking = isPending(v, b.dataset["offer"] ?? "", true);
			setText(b, checking ? "Checking…" : "Allow");
			b.toggleAttribute("data-pending", checking);
			if (checking) setAvailable(b, false);
		}
		el.operator.hidden = offers.length === 0;
		// Only where a user may add one, and there is room.
		el.form.hidden = legacy || full || v.kinds.length === 0;
		setText(el.hint, hintText(v));
		if (el.form.hidden) confirming = undefined;
		// Its own allow under way: the question was answered.
		if (confirming !== undefined && isPending(v, confirming.issuer, true))
			confirming = undefined;
		el.confirm.hidden = confirming === undefined;
		setText(el.confirmText, confirming?.question ?? "");
		setText(el.confirmUrl, confirming?.issuer ?? "");
		setText(
			el.confirmNote,
			confirming === undefined ? "" : confirmNote(s, confirming),
		);
		el.pending.hidden = (v.pending ?? []).length === 0;
		setText(el.pending, pendingText(v));
		const problem = refused ?? v.problem;
		el.problem.hidden = problem === undefined;
		setText(el.problem, problem ?? "");
		if (focused !== undefined)
			el.box
				.querySelector<HTMLElement>(
					`[data-trust="${CSS.escape(focused)}"], [data-offer="${CSS.escape(focused)}"]`,
				)
				?.focus();
	}

	/** Which buttons that grant show, and where. */
	function place(): Place {
		return {
			what: JSON.stringify([
				el.box.hidden,
				el.operator.hidden ? "" : el.operator.dataset["shown"],
				el.confirm.hidden ? "" : el.confirmUrl.textContent,
				el.again.hidden,
			]),
			where: JSON.stringify([
				el.operator.offsetTop,
				el.allow.offsetTop,
				el.signIn.offsetTop,
			]),
		};
	}

	/** The buttons that grant came, went or moved: they wait again (ES 5). */
	function mark(now: number): void {
		const at = place();
		const what = change(shownAs, at);
		shownAs = at;
		if (what === "none" || (what === "moved" && options.ownMove())) return;
		until = now + options.waitMs;
		for (const b of grantButtons()) setAvailable(b, false);
	}

	function grantButtons(): HTMLElement[] {
		return [
			...el.operator.querySelectorAll<HTMLElement>("button"),
			el.allow,
			el.signIn,
		];
	}

	el.form.addEventListener("submit", (event) => {
		event.preventDefault();
		const v = view;
		if (v === undefined || options.quiet()) return;
		const choice = chooseIssuer(v, v.operator, el.field.value);
		if (typeof choice === "string") {
			refused = choice;
			confirming = undefined;
		} else {
			refused = undefined;
			confirming = choice;
		}
		redraw();
		if (confirming !== undefined) el.cancel.focus();
	});
	el.field.addEventListener("input", () => {
		if (refused === undefined && confirming === undefined) return;
		refused = undefined;
		confirming = undefined;
		redraw();
	});
	el.allow.addEventListener("click", () => {
		const choice = confirming;
		if (
			choice === undefined ||
			isUnavailable(el.allow) ||
			options.quiet() ||
			isPending(view, choice.issuer, true)
		)
			return;
		send({ type: "trust-add", issuer: choice.issuer });
		confirming = undefined;
		el.field.value = "";
		redraw();
	});
	el.cancel.addEventListener("click", () => {
		confirming = undefined;
		redraw();
		el.field.focus();
	});
	el.signIn.addEventListener("click", () => {
		const provider = view?.provider;
		if (provider === undefined || isUnavailable(el.signIn) || options.quiet())
			return;
		send({ type: "sign-in", provider });
	});

	return {
		/** The user moved the buttons themselves (a fold): no wait for that. */
		settle(): void {
			shownAs = place();
		},
		show(s: PanelState): void {
			signIn = s.signIn;
			view = s.signIn?.connected === true ? s.signIn.autoConnect : undefined;
			draw();
			mark(Date.now());
		},
		/** "Allow" and "Sign in again" ready or not, from `now`; the panel's other waits in `movedUntil`. */
		arm(now: number, movedUntil: number): void {
			for (const b of grantButtons())
				setAvailable(
					b,
					!b.hasAttribute("data-pending") && now >= Math.max(movedUntil, until),
				);
		},
		/** Until when they wait (the panel's timer looks again till then). */
		until: () => until,
	};
}
