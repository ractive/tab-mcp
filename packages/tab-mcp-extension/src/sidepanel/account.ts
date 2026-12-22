/**
 * Signing this browser in at the relay, and its group (DEC-233). Where the
 * relay offers sign-in, the ways in are kept apart (owner, 2026-11-29:
 * "either you want to log in or you want to connect manually"). Signed out,
 * a box of its own, "Sign in for all your browsers", comes before "Connect
 * your AI app", which shows the code as without sign-in. Signed in, the box
 * is gone and "Connect your AI app" shows the account's way: which provider
 * to choose on the AI app's sign-in page, and a link "Connect an AI app to
 * only this browser" that brings the code back, both then under a heading
 * each, until "Connect your AI app" closes. "Your browsers", a card of its
 * own, shows only while signed in (or with a notice): "Signed in as
 * <address> with <provider>" and that the address connects the browsers
 * (DEC-239), the group's members (this browser first, tagged "This
 * browser"), each with the provider it signed in with, with Rename and Remove (asked in the panel first, no
 * `confirm()`), a notice when a browser joined, and Sign out. The AI apps
 * connected to all of them are in the AI access card's list, with the
 * others (main.ts). The worker does the rest (`worker/signin.ts`).
 *
 * A sign-in grants something: an AI app connected to the group reaches this
 * browser from then on. So its buttons take no click for a moment after
 * they came or moved, as "Always allow" and "Pin" (ES 5, DEC-228):
 * the panel's `arm()` calls `arm` here.
 */

import type { PanelCommand, PanelState, SignInView } from "../protocol.ts";
import { confirms } from "./card.ts";
import { change, NOWHERE, type Place } from "./place.ts";
import { isUnavailable, setAvailable } from "./question.ts";

/**
 * "Signed in as <address> with <provider>" (DEC-239). A sign-in of before
 * (an older extension's) shows the account's name it kept while its group
 * is the account's, and while not connected (the relay says which only
 * then); once the relay says it moved into the address's group, whose
 * address it was never told, only the provider.
 */
export function signedInText(view: SignInView): string {
	const account = view.account;
	if (account === undefined) return "Signed in.";
	if (account.address !== true && view.connected && view.legacy === undefined)
		return `Signed in with ${account.providerName}`;
	return `Signed in as ${account.displayName} with ${account.providerName}`;
}

/**
 * A sign-in of before groups were e-mail addresses (DEC-239): why to sign
 * in again, above "Sign in again with <provider>".
 */
export function legacyText(view: SignInView): string {
	const ways = waysText(view);
	return `This browser signed in before tab-mcp knew you by your e-mail address. Sign in again to join the group of your e-mail address: all your browsers signed in with that address${ways === "" ? "" : `, with ${ways},`} then work together.`;
}

/** "Google, Microsoft or GitHub": the providers that sign in with the same address. */
export function waysText(view: SignInView): string {
	const names = view.ways?.length
		? view.ways
		: view.account !== undefined
			? [view.account.providerName]
			: [];
	if (names.length <= 1) return names[0] ?? "";
	return `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
}

/**
 * Under "Signed in as …": the address is what joins the browsers, so the
 * other browsers sign in with the same one, with any provider (DEC-239).
 */
export function addressNoteText(view: SignInView): string {
	const ways = waysText(view);
	return `Your e-mail address connects your browsers. Sign in with the same address in your other browsers${ways === "" ? "" : `, with ${ways}`}.`;
}

/**
 * The line in "Connect your AI app" while signed in, in place of the
 * buttons: what to do on the AI app's sign-in page ("Signed in as …" is
 * "Your browsers"'s).
 */
export function pairingGroupText(view: SignInView | undefined): string {
	const account = view?.account;
	if (view === undefined || account === undefined || view.members === undefined)
		return "";
	// A sign-in of before: its account, which also moves its group (DEC-239).
	if (view.legacy !== undefined)
		return `On the sign-in page your AI app opens, choose ${account.providerName} and sign in as ${account.displayName}.`;
	if (account.address !== true)
		return `On the sign-in page your AI app opens, choose ${waysText(view)} and sign in with your e-mail address.`;
	return `On the sign-in page your AI app opens, choose ${waysText(view)} and sign in as ${account.displayName}.`;
}

/** What comes before the code: alone, and under its heading beside the account's way (signed in, asked for). */
export const CODE_INTRO = {
	alone: "Your AI app then opens a sign-in page. Type this code there:",
	way: "Type this code on the sign-in page your AI app opens:",
} as const;

export interface AccountElements {
	card: HTMLElement;
	/** "Sign in for all your browsers": the box before "Connect your AI app", signed out. */
	signInBox: HTMLElement;
	/** Signed in, under "Connect your AI app": which provider to choose, and the link to the code. */
	way: HTMLElement;
	/** The headings "All your browsers" and "Only this browser": only with both ways shown. */
	wayAll: HTMLElement;
	wayThis: HTMLElement;
	/** The code, with what belongs to it ("Fill in the code for me"). */
	code: HTMLElement;
	/** The line with the link that brings the code back while signed in, and its button. */
	codeInstead: HTMLElement;
	codeInsteadButton: HTMLElement;
	codeIntro: HTMLElement;
	pairingGroup: HTMLElement;
	signInProblem: HTMLElement;
	signIn: HTMLElement;
	pending: HTMLElement;
	signedIn: HTMLElement;
	/** Under it: the address connects the browsers. */
	addressNote: HTMLElement;
	/** A sign-in of before (DEC-239): why to sign in again, its button, its sign-in under way. */
	legacy: HTMLElement;
	legacyNote: HTMLElement;
	signInAgain: HTMLButtonElement;
	legacyPending: HTMLElement;
	noticeBox: HTMLElement;
	notice: HTMLElement;
	noticeOk: HTMLElement;
	problem: HTMLElement;
	members: HTMLElement;
	membersNote: HTMLElement;
	off: HTMLElement;
	signOut: HTMLElement;
}

const setText = (element: HTMLElement, text: string) => {
	if (element.textContent !== text) element.textContent = text;
};

/** How long an armed Remove or Disconnect waits for its second click. */
const ARMED_MS = 4000;

export function accountPanel(
	el: AccountElements,
	send: (command: PanelCommand) => void,
	options: {
		quiet: () => boolean;
		waitMs: number;
		/** "Connect your AI app" is open: the sign-in's buttons, and its problem by them, can be seen. */
		pairingShown: () => boolean;
		/** A button moved: true if the user's own click moved it; the panel then waits unseen. */
		ownMove: () => boolean;
		/** Something here changed its height outside a state (an armed button, a rename): the panel checks what moved. */
		resized?: () => void;
	},
) {
	let view: SignInView | undefined;
	/** Until when the sign-in buttons take no click: they came or moved. */
	let until = 0;
	let shownAs = NOWHERE;
	/** Signed in, the code was asked for with the link: shown until "Connect your AI app" closes. */
	let codeAsked = false;
	/** The member being renamed, if any. */
	let renaming: string | undefined;
	/** Renaming just started: its field takes the focus once. */
	let focusRename = false;
	/** Armed: the members whose Remove, the grants whose Disconnect, was clicked once. */
	const armed = new Map<
		string,
		{ at: number; timer: ReturnType<typeof setTimeout> }
	>();

	function arm(key: string): boolean {
		const was = armed.get(key);
		if (was === undefined) {
			armed.set(key, {
				at: Date.now(),
				timer: setTimeout(() => {
					armed.delete(key);
					redraw();
				}, ARMED_MS),
			});
			redraw();
			return false;
		}
		// The second click of a double click confirms nothing.
		if (!confirms(was.at, Date.now())) return false;
		clearTimeout(was.timer);
		armed.delete(key);
		redraw();
		return true;
	}

	function button(
		label: string,
		data: Record<string, string>,
		onClick: () => void,
		className = "small",
	): HTMLButtonElement {
		const b = document.createElement("button");
		b.type = "button";
		b.className = className;
		b.textContent = label;
		for (const [k, v] of Object.entries(data)) b.dataset[k] = v;
		b.addEventListener("click", onClick);
		return b;
	}

	function signInButtons(providers: SignInView["providers"]): HTMLElement[] {
		return providers.map((p) => {
			// The provider's name alone: the line above says "Sign in here".
			const b = button(
				p.name,
				{ provider: p.id },
				() => {
					// During the wait after they came or moved, the click does nothing.
					if (isUnavailable(b) || options.quiet()) return;
					send({ type: "sign-in", provider: p.id });
				},
				"",
			);
			b.setAttribute("aria-label", `Sign in with ${p.name}`);
			setAvailable(b, Date.now() >= until);
			return b;
		});
	}

	function memberRow(
		member: NonNullable<SignInView["members"]>[number],
		connected: boolean,
	): HTMLElement {
		const li = document.createElement("li");
		li.dataset["member"] = member.id;
		if (renaming === member.id) {
			const form = document.createElement("form");
			form.className = "member-rename";
			const input = document.createElement("input");
			input.type = "text";
			input.value = member.label;
			input.maxLength = 64;
			input.setAttribute("aria-label", `New name for ${member.label}`);
			const save = document.createElement("button");
			save.type = "submit";
			save.className = "small strong";
			save.textContent = "Save";
			const cancel = button("Cancel", {}, () => {
				renaming = undefined;
				redraw();
			});
			form.append(input, save, cancel);
			form.addEventListener("submit", (event) => {
				event.preventDefault();
				const label = input.value.trim();
				if (label !== "" && label !== member.label)
					send({ type: "rename-member", member: member.id, label });
				renaming = undefined;
				redraw();
			});
			li.append(form);
			if (focusRename) {
				focusRename = false;
				queueMicrotask(() => input.focus());
			}
			return li;
		}
		// Two lines, the same in every row: the dot and the name, then the
		// state, small; the buttons at the end, under it where they do not fit.
		const who = document.createElement("span");
		who.className = "app stacked";
		const dot = document.createElement("span");
		dot.className = member.online ? "dot on" : "dot";
		dot.setAttribute("aria-hidden", "true");
		const name = document.createElement("span");
		name.className = "app-name";
		name.textContent = member.label;
		// This browser: a tag by its name, in words (a screen reader reads
		// it with the name), not in the state line as well.
		if (member.self) {
			const tag = document.createElement("span");
			tag.className = "badge self";
			tag.textContent = "This browser";
			name.append(" ", tag);
		}
		const state = document.createElement("span");
		state.className = "host";
		state.textContent = [
			member.online ? "online" : "not online",
			member.providerName === undefined ? "" : `with ${member.providerName}`,
		]
			.filter((t) => t !== "")
			.join(" · ");
		who.append(dot, name, " ", state);
		li.append(who);
		if (connected) {
			const actions = document.createElement("span");
			actions.className = "member-buttons";
			actions.append(
				button("Rename", { rename: member.id }, () => {
					renaming = member.id;
					focusRename = true;
					redraw();
				}),
			);
			if (!member.self) {
				const key = `member:${member.id}`;
				const isArmed = armed.has(key);
				const remove = button(
					isArmed ? "Remove? Click again" : "Remove",
					{ remove: member.id },
					() => {
						if (arm(key)) send({ type: "remove-member", member: member.id });
					},
				);
				// Armed, it is another button to the eye too (DEC-160).
				remove.toggleAttribute("data-armed", isArmed);
				actions.append(remove);
			}
			li.append(actions);
		}
		return li;
	}

	/** Drawn again outside a state (an armed button, a rename): the panel checks what moved. */
	function redraw(): void {
		draw();
		options.resized?.();
	}

	/** Until when "Sign out" takes no click: it came or moved (a member came or went above it). */
	let signOutUntil = 0;
	let signOutAt = NOWHERE;

	/** Draw `view` again: after a state, a click that armed something, a rename. */
	function draw(): void {
		const v = view;
		const signedIn =
			v !== undefined && (v.members !== undefined || v.account !== undefined);
		// Connected to a relay that offers sign-in.
		const offers =
			v?.connected === true &&
			(v.providers.length > 0 || signedIn || v.pending !== undefined);
		// Signed out: the sign-in's box, before "Connect your AI app" and
		// only with it.
		const signInBox = offers && !signedIn && options.pairingShown();
		// A sign-in's problem by its buttons where they can be seen; else
		// (not connected, "Connect your AI app" closed) in "Your browsers".
		const problemByButtons = v?.problem !== undefined && signInBox;
		const problemInCard = v?.problem !== undefined && !problemByButtons;
		// "Your browsers": only signed in, with a notice (removed, expired),
		// or with a problem that cannot be shown by the buttons.
		el.card.hidden =
			v === undefined ||
			(!signedIn && v.notice === undefined && !problemInCard);
		el.signInBox.hidden = !signInBox;
		// Signed in, the account is the way in: the code is put away until
		// the link asks for it, and comes back put away the next time.
		const group = offers ? pairingGroupText(v) : "";
		const account = group !== "";
		if (!account || !options.pairingShown()) codeAsked = false;
		const both = account && codeAsked;
		el.way.hidden = !account;
		setText(el.pairingGroup, group);
		el.code.hidden = account && !both;
		el.codeInstead.hidden = !account || both;
		el.wayAll.hidden = !both;
		el.wayThis.hidden = !both;
		setText(el.codeIntro, both ? CODE_INTRO.way : CODE_INTRO.alone);
		if (v === undefined) {
			el.signInProblem.hidden = true;
			return;
		}
		const offered = v.providers.length > 0 && v.pending === undefined;
		// Made again only when they change: a keyboard user's focus stays.
		const providers = JSON.stringify(offered ? v.providers : []);
		if (el.signIn.dataset["shown"] !== providers) {
			el.signIn.dataset["shown"] = providers;
			el.signIn.replaceChildren(...(offered ? signInButtons(v.providers) : []));
		}
		el.signIn.hidden = !offered;
		el.pending.hidden = v.pending === undefined;
		setText(
			el.pending,
			v.pending === undefined
				? ""
				: `Signing in with ${v.pending}… Finish it in the tab that opened.`,
		);
		el.signedIn.hidden = !signedIn;
		setText(el.signedIn, signedIn ? signedInText(v) : "");
		const legacy = signedIn && v.legacy !== undefined;
		const note = signedIn && v.account !== undefined && !legacy;
		el.addressNote.hidden = !note;
		setText(el.addressNote, note ? addressNoteText(v) : "");
		el.legacy.hidden = !legacy;
		setText(el.legacyNote, legacy ? legacyText(v) : "");
		const again = legacy && v.pending === undefined;
		// Shown anew, it waits; after that `arm` alone decides, with the
		// panel's own wait after a move (ES 5, review of PR 280).
		if (again && el.signInAgain.hidden) setAvailable(el.signInAgain, false);
		el.signInAgain.hidden = !again;
		setText(
			el.signInAgain,
			again ? `Sign in again with ${v.account?.providerName ?? ""}` : "",
		);
		el.legacyPending.hidden = !legacy || v.pending === undefined;
		setText(
			el.legacyPending,
			legacy && v.pending !== undefined
				? `Signing in with ${v.pending}… Finish it in the tab that opened.`
				: "",
		);
		el.noticeBox.hidden = v.notice === undefined;
		setText(el.notice, v.notice ?? "");
		el.problem.hidden = !problemInCard;
		setText(el.problem, problemInCard ? (v.problem ?? "") : "");
		el.signInProblem.hidden = !problemByButtons;
		setText(el.signInProblem, problemByButtons ? (v.problem ?? "") : "");
		// The rows are made anew: a keyboard user's focus goes back to the
		// same button of the same row.
		const focused =
			document.activeElement instanceof HTMLElement &&
			el.card.contains(document.activeElement)
				? Object.entries(document.activeElement.dataset)[0]
				: undefined;
		// This browser first, the others in the relay's order.
		const members = (v.members ?? []).toSorted(
			(a, b) => Number(b.self) - Number(a.self),
		);
		if (renaming !== undefined && !members.some((m) => m.id === renaming))
			renaming = undefined;
		// The row being renamed stays as it is, with what was typed, its
		// selection and its focus: a state that comes meanwhile (a member
		// online, a notice) must not take the draft away.
		const editing =
			renaming === undefined
				? null
				: el.members.querySelector<HTMLElement>(
						`li[data-member="${CSS.escape(renaming)}"]`,
					);
		const field = editing?.querySelector("input") ?? null;
		const draft =
			field !== null && document.activeElement === field
				? [field.selectionStart, field.selectionEnd]
				: undefined;
		el.members.replaceChildren(
			...members.map((m) =>
				m.id === renaming && field !== null && editing !== null
					? editing
					: memberRow(m, v.connected),
			),
		);
		if (field !== null && draft !== undefined) {
			field.focus();
			field.setSelectionRange(draft[0] ?? null, draft[1] ?? null);
		}
		const removing = [...armed.keys()].some((k) => k.startsWith("member:"));
		el.membersNote.hidden = members.length === 0;
		setText(
			el.membersNote,
			members.length === 0
				? ""
				: removing
					? "Removing a browser signs it out: AI apps connected to all your browsers can no longer reach it. If it signs in again, you are told here."
					: `The browsers signed in with this e-mail address (at most ${v.maxMembers ?? 16}). Rename one to tell them apart.`,
		);
		el.off.hidden = v.connected || !signedIn;
		el.signOut.hidden = !v.connected || v.members === undefined;
		// One click signs out: after it came or moved under the pointer (a
		// browser joined or left above it, the notice came or went), it waits
		// as the other buttons that act at once (ES 5).
		const signOutIs = signOutPlace();
		const signOut = change(signOutAt, signOutIs);
		signOutAt = signOutIs;
		if (waits(signOut) && !el.signOut.hidden)
			signOutUntil = Date.now() + options.waitMs;
		setAvailable(el.signOut, Date.now() >= signOutUntil);
		if (focused !== undefined) {
			const [key, value] = focused;
			const attribute = `data-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
			el.card
				.querySelector<HTMLElement>(
					`[${attribute}="${CSS.escape(value ?? "")}"]`,
				)
				?.focus();
		}
	}

	// Signs in, as the sign-in buttons do: it waits after it came or moved (ES 5).
	el.signInAgain.addEventListener("click", () => {
		const provider = view?.legacy?.provider;
		if (
			provider === undefined ||
			isUnavailable(el.signInAgain) ||
			options.quiet()
		)
			return;
		send({ type: "sign-in", provider });
	});
	el.noticeOk.addEventListener("click", () =>
		send({ type: "dismiss-sign-in-notice" }),
	);
	el.signOut.addEventListener("click", () => {
		if (isUnavailable(el.signOut) || options.quiet()) return;
		send({ type: "sign-out" });
	});
	// Shows a code and grants nothing: no wait. The link goes away with the
	// click, so the focus moves to the heading the code is under.
	el.codeInsteadButton.addEventListener("click", () => {
		if (options.quiet()) return;
		codeAsked = true;
		redraw();
		el.wayThis.focus();
	});

	/** Whether "Sign out" shows, and where. */
	function signOutPlace(): Place {
		return {
			what: String(el.signOut.hidden),
			where: String(el.signOut.offsetTop),
		};
	}

	/** Which sign-in buttons show, and where. */
	function signInPlace(): Place {
		return {
			what: JSON.stringify([
				el.signIn.hidden ? "" : el.signIn.dataset["shown"],
				el.signInAgain.hidden,
			]),
			where: JSON.stringify([el.signIn.offsetTop, el.signInAgain.offsetTop]),
		};
	}

	/** The wait that shows: not for what the user's own click moved. */
	function waits(what: ReturnType<typeof change>): boolean {
		return what === "other" || (what === "moved" && !options.ownMove());
	}

	return {
		/** The user moved the buttons themselves (a fold): no wait for that. */
		settle(): void {
			if (view === undefined) return;
			signOutAt = signOutPlace();
			shownAs = signInPlace();
		},
		show(s: PanelState): void {
			view = s.signIn;
			draw();
			// The buttons came, went or moved: they wait again (ES 5).
			const at = signInPlace();
			const signIn = change(shownAs, at);
			shownAs = at;
			if (waits(signIn) && (!el.signIn.hidden || !el.signInAgain.hidden))
				until = Date.now() + options.waitMs;
		},
		/** The sign-in buttons ready or not, from `now`; the panel's other waits in `movedUntil`. */
		arm(now: number, movedUntil: number): void {
			for (const b of [
				...el.signIn.querySelectorAll<HTMLElement>("button"),
				el.signInAgain,
			])
				setAvailable(b, now >= Math.max(movedUntil, until));
			setAvailable(el.signOut, now >= signOutUntil);
		},
		/** Until when the buttons wait (the panel's timer looks again till then). */
		until: () => Math.max(until, signOutUntil),
	};
}
