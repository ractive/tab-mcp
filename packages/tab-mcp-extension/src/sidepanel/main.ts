/**
 * The side panel: a view of the connection, which lives in the service
 * worker (DEC-116). It shows the state the worker sends over the panel's
 * port and sends the user's commands back: AI access on and off, pairing,
 * the connected apps, the relay address, the tools allowed without asking,
 * and the answers to tools that ask first. Closing it changes nothing but
 * pairing, which stops.
 */

import {
	allSitesButton,
	askBeforeSignIn,
	FIREFOX,
	PANEL,
	PANEL_TEXTS,
	PRODUCT,
	type RequestDataCollection,
} from "../browser.ts";
import {
	PANEL_PORT,
	type PanelCommand,
	type PanelState,
	type QuestionSummary,
	type TabView,
	type ToolDetails,
	type ToolView,
	type WorkerMessage,
} from "../protocol.ts";
import { relayProblem } from "../relay.ts";
import { allSitesToRemove, EVERYWHERE } from "../tabs.ts";
import { servedWindow } from "../worker/panel-window.ts";
import { accountPanel } from "./account.ts";
import { autoConnectPanel } from "./auto-connect.ts";
import { CallsView, summaryText } from "./calls.ts";
import {
	allowAllLabel,
	allowAllView,
	allowDelayMs,
	allowSiteView,
	alwaysAllowNote,
	alwaysAllowSite,
	cardView,
	confirms,
	disconnectAllLabel,
	disconnectAllNote,
	ICON_AFTER,
	introText,
	libraryNotes,
	noAccessText,
	SWITCH_WAIT_MS,
	type SwitchIntent,
	switchExpiry,
	switchShown,
	webmcpNote,
} from "./card.ts";
import { controlPanel } from "./control.ts";
import { fillPanel } from "./fill.ts";
import { Glow } from "./glow.ts";
import { Liveness } from "./liveness.ts";
import {
	expiredText,
	isUnavailable,
	questionAnnouncement,
	questionCard,
	setAvailable,
	setReady,
	updateCountdowns,
} from "./question.ts";
import { copyButton, copyText, SELECTED, setupSteps } from "./setup.ts";
import { cardSubject, targetShown } from "./target.ts";
import { detailsBlock, detailsButton } from "./tool-info.ts";

const $ = <T extends HTMLElement>(id: string) =>
	document.getElementById(id) as T;

/**
 * Set an element's text only when it changes: a live region (`role="alert"`
 * or `"status"`) would be read out again on every state, and a selection in
 * it would be lost.
 */
function setText(element: HTMLElement, text: string): void {
	if (element.textContent !== text) element.textContent = text;
}

/**
 * The access line: `text`, with the extension's own 16 px icon right after
 * the words that ask for a click on it (`ICON_AFTER`), so that the user
 * knows what to look for. Decorative: empty alt, hidden from screen readers
 * (the words say it); the text stays the same, the icon has no space of its
 * own in it. Only when it changes, as `setText`: the line is a live region.
 */
function setAccessText(element: HTMLElement, text: string): void {
	// Also inside a sentence ("… and click the tab-mcp icon there …").
	const at = text.toLowerCase().indexOf(ICON_AFTER.toLowerCase());
	if (at < 0) {
		setText(element, text);
		return;
	}
	if (element.textContent === text && element.querySelector("img") !== null)
		return;
	const end = at + ICON_AFTER.length;
	const icon = document.createElement("img");
	icon.src = chrome.runtime.getURL("icons/icon-16.png");
	icon.alt = "";
	icon.width = 16;
	icon.height = 16;
	icon.className = "inline-icon";
	icon.setAttribute("aria-hidden", "true");
	element.replaceChildren(text.slice(0, end), icon, text.slice(end));
}

$("focus-hint").textContent = `Click into the ${PANEL} to answer.`;
// The button's label in one place (`allSitesButton`).
$("allow-all").textContent = allSitesButton;

// The browser's name where the panel's page names it (the page itself
// names none): Firefox, Edge, Chrome or "Your browser".
if (FIREFOX) document.title = PRODUCT;
for (const [id, text] of Object.entries(PANEL_TEXTS)) {
	const element = document.getElementById(id);
	if (element) element.textContent = text;
}

/**
 * The window whose panel this is: its own, or, in a panel window (Firefox,
 * for a notification's click), the window it serves.
 */
const served = servedWindow(globalThis.location?.search ?? "");
const windowId = served ?? (await chrome.windows.getCurrent()).id;
// A panel window closes with the window it serves, or at once if it is gone.
if (served !== undefined) {
	chrome.windows.onRemoved.addListener((id) => {
		if (id === served) window.close();
	});
	chrome.windows.get(served).catch(() => window.close());
}

let port: chrome.runtime.Port | undefined;
let state: PanelState | undefined;
/** The user asked to add another AI app (with apps paired already). */
let addingApp = false;
/** What the worker was told: pairing on (codes come only then). */
let pairing = false;
/** Disconnect asks first: the apps whose button was clicked once. */
const disconnectArmed = new Map<
	string,
	{ at: number; timer: ReturnType<typeof setTimeout> }
>();
/** The user's flip of the AI access switch, while the worker acts on it. */
let switchIntent: SwitchIntent | undefined;
/** In the code's place until the relay sends one: as wide as a code. */
const CODE_PLACEHOLDER = "––––-––––";

/** "Disconnect all AI apps" with apps connected asks first: a second click does it. */
let disconnectAllArmed = false;
/** The address the setup steps were made for. */
let stepsFor = "";

function send(command: PanelCommand): void {
	try {
		port?.postMessage(command);
	} catch {
		// The worker went away; the port reconnects and the view follows.
	}
}

/**
 * The port to the worker. Chrome ends it when the worker stops (an update,
 * a reload): connect again, which starts the worker.
 */
function connect(): void {
	let opened: chrome.runtime.Port;
	try {
		opened = chrome.runtime.connect({ name: PANEL_PORT });
	} catch {
		// The extension was updated, reloaded or removed: this panel belongs
		// to the version before and can reach nothing any more.
		port = undefined;
		problem(
			`The ${PRODUCT} was updated or reloaded: close and open this panel again.`,
		);
		return;
	}
	port = opened;
	liveness.heard(Date.now());
	opened.onMessage.addListener((message: WorkerMessage) => {
		if (abandoned.has(opened)) return; // given up on (`checkPort`)
		liveness.heard(Date.now());
		if (message?.type === "question-args") args.set(message.id, message.args);
		else if (message?.type === "state") show(message.state);
		else if (message?.type === "calls") calls.set(message.calls);
		else if (message?.type === "tool-details")
			gotDetails(message.tabId, message.name, message.details);
		else if (message?.type === "call") calls.put(message.call);
	});
	opened.onDisconnect.addListener(() => {
		// A port given up on (`checkPort`) has its successor already.
		if (abandoned.has(opened)) return;
		if (port === opened) port = undefined;
		// No state comes any more, or not before the restarted worker's first:
		// the glow ends now (DEC-225), and that state puts it back if a call
		// really runs.
		glow.update({ status: "off", calling: false });
		setTimeout(connect, 250);
	});
	if (windowId !== undefined) send({ type: "hello", windowId });
	sendVisible();
	if (pairing) send({ type: "pair", on: true });
	// A restarted worker has a list of its own (empty): open, it comes again.
	if (callsSection.open) send({ type: "calls", open: true });
	// Details asked of the worker before: asked again.
	for (const name of openDetails) if (!details.has(name)) askDetails(name);
}

/** The port still carries the worker's state (`Liveness`). */
const liveness = new Liveness(Date.now());
/** Ports given up on: what they still bring is not the worker's now. */
const abandoned = new WeakSet<chrome.runtime.Port>();

/**
 * While on screen: ask for the state when nothing came for a while, at once
 * (`soon`) when the panel comes back on screen, and connect again when no
 * answer comes: a port can die without `onDisconnect` (Firefox).
 */
function checkPort(soon = false): void {
	if (port === undefined || document.visibilityState !== "visible") return;
	const step = liveness.check(Date.now(), soon);
	if (step === "ask") send({ type: "sync" });
	else if (step === "reconnect") {
		const dead = port;
		abandoned.add(dead);
		port = undefined;
		try {
			dead.disconnect();
		} catch {
			// Gone already.
		}
		connect();
	}
}
setInterval(() => checkPort(), 1_000);
document.addEventListener("visibilitychange", () => checkPort(true));

// --- Recent activity (DEC-226) ---

const callsSection = $<HTMLDetailsElement>("calls");
const calls = new CallsView($("calls-list"), $("calls-empty"), {
	drawn: () => showCallCount(),
});

/**
 * The count in the summary: the list's while open (it may be ahead of the
 * last state), else the state's.
 */
function showCallCount(): void {
	const count = callsSection.open ? calls.count : (state?.recentCalls ?? 0);
	setText($("calls-summary"), summaryText(count));
}

// Asked for when it opens, its changes while it is open; nothing while closed.
callsSection.addEventListener("toggle", () => {
	send({ type: "calls", open: callsSection.open });
	showCallCount();
});

// --- The AI app ---

/** Tell the worker whether to pair (codes come only then). */
function syncPairing(on: boolean): void {
	if (on === pairing) return;
	pairing = on;
	send({ type: "pair", on });
}

/**
 * An AI app's Disconnect; `group`: one connected to all the browsers signed
 * in with this e-mail address (DEC-233, DEC-239), which it disconnects from all of them.
 * One connected through auto-connect (iteration 55) has "Stop auto-connect"
 * instead: it would connect again at once, so its organisation's trust
 * goes, and with it every AI app connected through it. Keyed by the trust
 * and the app, not the grant's id, which the AI app's own revocation changes.
 */
function disconnectButton(
	grant: PanelState["grants"][number],
	group = false,
): HTMLElement {
	const button = document.createElement("button");
	button.type = "button";
	// An outlined button: plain grey text read as a state ("disconnected").
	button.className = "small";
	const auto = group ? grant.autoConnect : undefined;
	const key =
		auto !== undefined
			? `auto:${auto.issuer} ${grant.host}`
			: group
				? `group:${grant.grantId}`
				: grant.grantId;
	// Its removal on its way: says so, and takes no second one.
	const stopping =
		auto !== undefined &&
		(state?.signIn?.stopping?.includes(auto.issuer) ?? false);
	if (stopping) disconnectArmed.delete(key);
	const armed = !stopping && disconnectArmed.has(key);
	button.textContent = stopping
		? "Stopping…"
		: armed
			? auto !== undefined
				? "Stop auto-connect? Click again"
				: group
					? "Disconnect from all? Click again"
					: "Disconnect? Click again"
			: auto !== undefined
				? "Stop auto-connect"
				: "Disconnect";
	// Armed, it is another button to the eye too (DEC-160).
	button.toggleAttribute("data-armed", armed);
	button.dataset["grant"] = key;
	if (stopping) button.setAttribute("aria-disabled", "true");
	button.addEventListener("click", () => {
		if (stopping) return;
		const armed = disconnectArmed.get(key);
		if (armed === undefined) {
			// Asks first: the app has to be added and paired again after.
			disconnectArmed.set(key, {
				at: Date.now(),
				timer: setTimeout(() => {
					disconnectArmed.delete(key);
					if (state) showConnection(state);
				}, 4000),
			});
		} else {
			// The second click of a double click confirms nothing.
			if (!confirms(armed.at, Date.now())) return;
			clearTimeout(armed.timer);
			disconnectArmed.delete(key);
			send(
				auto !== undefined
					? {
							type: "trust-remove",
							issuer: auto.issuer,
							grantId: grant.grantId,
						}
					: group
						? { type: "revoke-group-grant", grantId: grant.grantId }
						: { type: "revoke", grantId: grant.grantId },
			);
		}
		if (state) showConnection(state);
	});
	return button;
}

/**
 * While an AI app calls, the AI access switch glows (DEC-225): an attribute
 * on its label, which draws the ring and the halo behind the track.
 */
const glow = new Glow((on) =>
	$("ai-switch").closest(".switch")?.toggleAttribute("data-calling", on),
);

function showConnection(s: PanelState): void {
	glow.update(s);
	// Adding another app ends with the connection, or once none is paired.
	if (s.status !== "on") addingApp = false;
	const view = cardView(s, addingApp);
	$("state").dataset["state"] = s.status;
	setText($("state-text"), view.stateText);
	$("state").classList.toggle("visually-hidden", !view.stateShown);
	$("intro").hidden = !view.intro;
	// The organization's address, also one that is not valid (DEC-238): not
	// the relay used before it.
	setText(
		$("intro"),
		view.intro ? introText(s.managedRelay?.relay ?? s.relay) : "",
	);
	$("grants-note").hidden = view.grantsNote === "";
	setText($("grants-note"), view.grantsNote);
	// Also while connecting or retrying, so the user can stop it.
	const shown = switchShown(view.switchOn, switchIntent, Date.now());
	switchIntent = shown.intent;
	($("ai-switch") as HTMLInputElement).checked = shown.checked;
	$("ai-switch").setAttribute("aria-checked", String(shown.checked));
	$("connect").hidden = !view.turnOn;
	$("problem").hidden = s.problem === undefined;
	setText($("problem"), s.problem ?? "");
	// Not while the organization's address is not valid: its "Disconnect
	// all AI apps" would need the connection that is refused (DEC-238).
	$("replaced").hidden = s.replaced === undefined || isBlocked(s);
	setText(
		$("replaced-text"),
		s.replaced?.sibling
			? "tab-mcp was opened somewhere else in this browser. Your AI apps now use that one."
			: "Another tab or program took this browser's place: your AI apps may now use it instead. “Disconnect all AI apps” stops that.",
	);
	// A keyboard user's focus stays on the app's Disconnect, which is made
	// anew: the second Enter of the two-step Disconnect must find it.
	const focused =
		document.activeElement instanceof HTMLElement &&
		document.activeElement.closest("#grants") !== null
			? document.activeElement.dataset["grant"]
			: undefined;
	// One list: the AI apps connected to this browser, then those connected
	// to all the browsers of its account (DEC-233), marked so.
	const listed = [
		...s.grants.map((grant) => ({ grant, group: false })),
		...(s.signIn?.grants ?? []).map((grant) => ({ grant, group: true })),
	];
	// Its heading, as "Your browsers" has one: only with an AI app listed.
	$("grants-heading").hidden = listed.length === 0;
	$("grants").replaceChildren(
		...listed.map(({ grant, group }) => {
			const li = document.createElement("li");
			// The row says the state (a green dot: connected); the button acts.
			// The same two lines in every row: the dot and the name, then
			// the host (and "all your browsers"), small.
			const app = document.createElement("span");
			app.className = "app stacked";
			const dot = document.createElement("span");
			// Green only while connected: off, connecting or retrying the
			// apps keep their access but cannot reach the tab now.
			dot.className = s.status === "on" ? "dot on" : "dot";
			dot.setAttribute("aria-hidden", "true");
			const name = document.createElement("span");
			name.className = "app-name";
			name.textContent = grant.name || grant.host;
			app.append(dot, name);
			const where = [
				grant.name ? grant.host : "",
				group && grant.autoConnect !== undefined
					? `auto-connect from ${grant.autoConnect.name}`
					: "",
				group ? "all your browsers" : "",
			]
				.filter((t) => t !== "")
				.join(" · ");
			if (where !== "") {
				const host = document.createElement("span");
				host.className = "host";
				host.textContent = where;
				app.append(" ", host);
			}
			// Disconnect goes through the relay: only while connected (EQ 8).
			li.append(app);
			if (view.disconnect) li.append(disconnectButton(grant, group));
			return li;
		}),
	);
	if (focused !== undefined)
		$("grants")
			.querySelector<HTMLButtonElement>(
				`button[data-grant="${CSS.escape(focused)}"]`,
			)
			?.focus();
	syncPairing(view.pairing);
	$("pairing").hidden = !view.pairing;
	$("add-app").hidden = !view.addApp;
	$("pair-done").hidden = !view.done;
	// The address only while pairing: it is what an AI app is added with.
	// Set only when it changes: a failed Copy selects it in place (EQ 16).
	// Shown whole, on as many lines as it takes: no tooltip (DEC-160).
	setText($("address"), view.address);
	// The steps name the address: made again only when it changes, so a
	// "Copied" and the focus on a Copy stay. Shown with the address.
	if (view.address !== stepsFor) {
		stepsFor = view.address;
		$("setup-steps").replaceChildren(
			...(view.address === ""
				? []
				: setupSteps(document, view.address, copyStatus)),
		);
	}
	$("setup").hidden = view.address === "";
	const code = s.code;
	// As the relay sends it (`XXXX-XXXX`, DEC-196): grouped already.
	setText($("code"), code ?? CODE_PLACEHOLDER);
	($("copy-code") as HTMLButtonElement).disabled = code === undefined;
	// It asks first whenever it disconnects something: an AI app of this
	// browser's, or one of the group's through this browser's sign-in.
	const note = disconnectAllNote(s);
	setText($("disconnect-all"), disconnectAllLabel(s));
	if (note === "") disconnectAllArmed = false;
	setText($("disconnect-all-note"), note);
	$("disconnect-all-note").hidden = !disconnectAllArmed;
	$("disconnect-all").toggleAttribute("data-armed", disconnectAllArmed);
	// Drawn outside a state (an armed Disconnect, "+ Connect another AI app"):
	// what is below may have moved.
	checkPositions();
}

// --- Questions ---

/** Since when the panel has been visible and focused, if it is. */
let focusedSince: number | undefined;
const cards = new Map<
	string,
	{ card: HTMLElement; shownAt: number; question: QuestionSummary }
>();
/** Each question's arguments, sent once before the state that lists it. */
const args = new Map<string, string>();
/** How long the notice of a question nobody answered stays, unless dismissed (EQ 13). */
const NOTICE_MS = 15_000;

/**
 * Until when the panel's controls that allow something take no click after
 * its layout moved under the pointer (a notice at the top came or went, the
 * button over the list changed): a click meant for what was there must not
 * land on "Always allow all" or an "Always allow" switch that came there
 * instead (ES 5). Shown: they wait in the disabled look.
 */
let movedUntil = 0;
/**
 * Until when the same controls ignore a click after the questions' dialog
 * closed: the second click of a double click on its last "Allow once" lands
 * on the panel under it. Not shown, as the switches would flicker after every
 * answer. Where scrollbars take room (Linux, Windows) and the panel does not
 * scroll, the panel can also move sideways by a scrollbar's width at the
 * close: it keeps a scrollbar while a question waits, so the question keeps
 * its width (style.css). That moves right-aligned controls (an AI app's
 * Disconnect, the AI access switch, the tools' switches) by that much; under
 * the dialog's buttons, at its left, lies text that does not move, and the
 * tools' switches take no click until this passes.
 */
let quietUntil = 0;
const quiet = (): boolean => Date.now() < quietUntil;
/**
 * Until when the tools' switches ignore a click, unseen, after the list
 * came with a switch to another tab (DEC-228). Only theirs: "Unpin" and the
 * other buttons of the card did not move or change their meaning with it,
 * and a wait that does not show would drop their click while they look
 * ready ("I clicked Unpin and nothing happened": the click came between the
 * pin's own wait and this one's end).
 */
let toolsQuietUntil = 0;
const toolsQuiet = (): boolean => quiet() || Date.now() < toolsQuietUntil;
/** The button over the tool list as last shown: its visibility, label and tools. */
let allowAllShown = "";
/**
 * The tab the panel shows, and whether its tools were read since it came to
 * the front (the worker gives `origin` once they were). The list that comes
 * with a switch to another tab waits as any other (a page can time a switch:
 * a tab it opened closes itself, and its opener comes to the front; it can
 * hold back its first read), but unseen, as after the dialog: the switches
 * show at once whether they are on (DEC-228).
 */
let shownTab: number | undefined;
let toolsRead = false;

function showQuestions(questions: QuestionSummary[], expired: string[]): void {
	const ids = new Set(questions.map((q) => q.id));
	for (const id of args.keys()) if (!ids.has(id)) args.delete(id);
	let removed = false;
	const ranOut: { card: HTMLElement; notice: HTMLElement }[] = [];
	for (const [id, { card, question }] of cards)
		if (!ids.has(id)) {
			// The worker says it ran out unanswered: the tool did not run.
			if (expired.includes(id))
				ranOut.push({ card, notice: expiredNotice(question) });
			else card.remove();
			cards.delete(id);
			removed = true;
		}
	if (removed) {
		// Every question left moved up in the dialog: it waits again, as if
		// just shown.
		const now = Date.now();
		for (const entry of cards.values()) entry.shownAt = now;
	}
	for (const q of questions)
		if (!cards.has(q.id)) {
			const card = questionCard(
				{ ...q, args: args.get(q.id) ?? "" },
				(answer) => send({ type: "answer", id: q.id, answer }),
			);
			// Above the focus hint, which then comes and goes under the
			// questions and moves none of their buttons.
			$("focus-hint").before(card);
			const now = Date.now();
			cards.set(q.id, { card, shownAt: now, question: q });
			// A short line for screen readers, not the card with its arguments
			// (up to 1 MiB) as a live region (EQ 11).
			announce(questionAnnouncement(q));
		}
	// Said for a few seconds where the card was while the dialog stays open
	// for other questions (it covers the panel's top), else at the top.
	for (const { card, notice } of ranOut)
		if (cards.size > 0) card.replaceWith(notice);
		else {
			card.remove();
			noticeAtTop(notice);
		}
	showDialog(cards.size > 0);
	arm();
}

/** A notice over the panel's top, wherever it is scrolled to. */
function noticeAtTop(notice: Element): void {
	$("question-notices").append(notice);
}

/**
 * The questions in a modal dialog, over the panel wherever it is scrolled to
 * (the panel's top was out of sight, scrolled down to the tool list or opened
 * from a notification there): the rest of the panel is inert while one waits.
 * The first focusable element takes the focus; Allow waits as before.
 */
function showDialog(open: boolean): void {
	const dialog = $("questions") as HTMLDialogElement;
	if (open && !dialog.open) dialog.showModal();
	else if (!open && dialog.open) {
		// Its notices stay for their time, at the panel's top.
		for (const notice of dialog.querySelectorAll(".question-notice"))
			noticeAtTop(notice);
		// With the close, not at its event a task later.
		quietUntil = Date.now() + allowDelayMs;
		dialog.close();
		arm();
	}
}

// Escape does not close it: a question ends with an answer or its time.
// `cancel` is not always cancelable (Chrome's close watchers, without a
// user activation), so the key is stopped too, and a dialog closed while
// questions wait opens again.
$("questions").addEventListener("keydown", (event) => {
	if (event.key === "Escape") event.preventDefault();
});
$("questions").addEventListener("cancel", (event) => event.preventDefault());
$("questions").addEventListener("close", () => {
	if (cards.size > 0) ($("questions") as HTMLDialogElement).showModal();
	else {
		// A close showDialog did not make (Escape): the quiet time from now.
		quietUntil = Math.max(quietUntil, Date.now() + allowDelayMs);
		arm();
	}
});

/**
 * Say `text` in the questions' status line, for screen readers: emptied
 * first, so the same line twice (two questions for the same tool) is said
 * twice. Lines that come within the same moment (two questions in one
 * state) are said together, none dropped.
 */
let announcing: ReturnType<typeof setTimeout> | undefined;
const toAnnounce: string[] = [];
function announce(text: string): void {
	$("question-status").textContent = "";
	$("question-status-modal").textContent = "";
	toAnnounce.push(text);
	clearTimeout(announcing);
	announcing = setTimeout(() => {
		// While the dialog is open the rest of the panel is inert, and out of
		// the accessibility tree: the line goes to the dialog's own.
		const open = ($("questions") as HTMLDialogElement).open;
		$(open ? "question-status-modal" : "question-status").textContent =
			toAnnounce.splice(0).join(" ");
	}, 50);
}

/** What is left of a question that nobody answered in time (EQ 13). */
function expiredNotice(q: QuestionSummary): HTMLElement {
	const notice = document.createElement("div");
	notice.className = "question-notice";
	const text = document.createElement("p");
	text.textContent = expiredText(q);
	const dismiss = document.createElement("button");
	dismiss.type = "button";
	dismiss.className = "quiet small";
	dismiss.textContent = "OK";
	dismiss.setAttribute("aria-label", "Dismiss");
	notice.append(text, dismiss);
	announce(text.textContent);
	const remove = () => {
		if (!notice.isConnected) return;
		const inDialog = notice.parentElement?.id === "questions";
		notice.remove();
		// In the dialog the questions below it moved up: they wait again as
		// if just shown. At the top it floats over the panel: nothing moves.
		if (inDialog) {
			const now = Date.now();
			for (const entry of cards.values()) entry.shownAt = now;
			arm();
		}
	};
	dismiss.addEventListener("click", remove);
	setTimeout(remove, NOTICE_MS);
	return notice;
}

/**
 * Allow counts once the panel has been visible and focused for
 * allowDelayMs with the question shown; leaving it starts the wait again.
 */
function arm(): void {
	const now = Date.now();
	if (document.visibilityState === "visible" && document.hasFocus())
		focusedSince ??= now;
	else focusedSince = undefined;
	for (const { card, shownAt } of cards.values())
		setReady(
			card,
			focusedSince !== undefined &&
				now - Math.max(shownAt, focusedSince) >= allowDelayMs,
		);
	updateCountdowns($("questions"), now);
	// Why Allow waits while the focus is elsewhere (the page, the AI app): the
	// wait starts only with a click into the panel (DEC-087).
	$("focus-hint").hidden = cards.size === 0 || focusedSince !== undefined;
	// `aria-disabled`, not `disabled`: a focused control keeps its focus and
	// its place in the tab order during the wait (EQ 11).
	for (const control of document.querySelectorAll<HTMLElement>(
		"input.always-allow, #allow-tools, #allow-site",
	))
		setAvailable(
			control,
			control.dataset["covered"] === undefined && now >= movedUntil,
		);
	setAvailable($("pin"), pinPossible && now >= Math.max(movedUntil, pinUntil));
	setAvailable($("pin-instead"), now >= Math.max(movedUntil, insteadUntil));
	account.arm(now, movedUntil);
	autoConnect.arm(now, movedUntil);
	// The quiet after the dialog, or the tools' after a switch, for the
	// end-to-end tests: no look.
	document.body.toggleAttribute(
		"data-quiet",
		now < Math.max(quietUntil, toolsQuietUntil),
	);
}

setInterval(() => {
	const now = Date.now();
	if (
		cards.size > 0 ||
		now <
			Math.max(
				movedUntil,
				quietUntil,
				toolsQuietUntil,
				pinUntil,
				insteadUntil,
				account.until(),
				autoConnect.until(),
			) +
				200
	)
		arm();
}, 100);
for (const type of ["focus", "blur", "visibilitychange"])
	window.addEventListener(type, arm);

/** Tell the worker whether the panel is on screen (not covered by another's). */
function sendVisible(): void {
	send({ type: "visible", visible: document.visibilityState === "visible" });
}
document.addEventListener("visibilitychange", sendVisible);

// --- The tab AI apps work in ---

function badge(text: string, kind = ""): HTMLElement {
	const span = document.createElement("span");
	span.className = `badge ${kind}`.trim();
	span.textContent = text;
	return span;
}

/**
 * The tool's "Always allow" switch, for this site: on, it runs without
 * asking, for every connected AI app; off (the default), it asks before each
 * call. A switch with a label that stays, not a badge that changes its text
 * (EQ 9, EQ 11). On grants, as a permission switch does (DEC-184).
 */
function alwaysAllowSwitch(
	origin: string,
	tool: ToolView,
	covered: boolean,
): HTMLElement {
	const label = document.createElement("label");
	label.className = "allow-switch";
	const input = document.createElement("input");
	input.type = "checkbox";
	input.className = "always-allow";
	input.setAttribute("role", "switch");
	// The site's switch is on (DEC-237): on whatever its own state, and it
	// takes no click until that one is off.
	input.checked = tool.allowed || covered;
	if (covered) input.dataset["covered"] = "";
	input.dataset["tool"] = tool.name;
	input.setAttribute("aria-label", `Always allow: ${tool.title ?? tool.name}`);
	// What on and off do is a line over the list, not a tooltip (DEC-160).
	// Covered: the site's switch, the one that turns it off, is named too.
	input.setAttribute(
		"aria-describedby",
		covered ? "always-allow-note allow-site-label" : "always-allow-note",
	);
	setAvailable(input, !covered && Date.now() >= movedUntil);
	input.addEventListener("click", (event) => {
		// During the wait after the layout moved the click does nothing.
		if (isUnavailable(input) || toolsQuiet()) {
			event.preventDefault();
			return;
		}
		send({
			type: "set-allowed",
			origin,
			name: tool.name,
			on: input.checked,
		});
	});
	const text = document.createElement("span");
	text.textContent = "Always allow";
	text.setAttribute("aria-hidden", "true");
	label.append(input, text);
	return label;
}

/**
 * The tools whose "Details" are open, and what the worker sent for each
 * (`null`: it has none): of the tab and site `detailsOf` names. Another tab
 * or site closes them all; a tool closed and opened is asked again.
 */
const openDetails = new Set<string>();
const details = new Map<string, ToolDetails | null>();
let detailsOf = "";

function askDetails(name: string): void {
	const tabId = state?.tab?.tabId;
	if (tabId !== undefined) send({ type: "tool-details", tabId, name });
}

/**
 * A block opened, closed or changed its text: the rows under it moved, and
 * their switches wait as after any move (DEC-228), so that a click meant for
 * one row's switch does not turn another's.
 */
function rowsMoved(): void {
	movedUntil = Date.now() + allowDelayMs;
	arm();
}

function gotDetails(
	tabId: number,
	name: string,
	sent: ToolDetails | undefined,
): void {
	if (state?.tab?.tabId !== tabId || !openDetails.has(name)) return;
	const next = sent ?? null;
	// Asked again with a state (see `drawTools`): as before, nothing moves.
	if (
		details.has(name) &&
		JSON.stringify(details.get(name)) === JSON.stringify(next)
	)
		return;
	details.set(name, next);
	drawTools(state.tab);
	rowsMoved();
	checkPositions();
}

/** A click on a tool's "Details": its block opens or closes. */
function toggleDetails(name: string): void {
	if (openDetails.delete(name)) details.delete(name);
	else {
		openDetails.add(name);
		askDetails(name);
	}
	drawTools(state?.tab);
	rowsMoved();
	checkPositions();
}

function toolItem(
	origin: string,
	canAllow: boolean,
	covered: boolean,
	tool: ToolView,
	index: number,
): HTMLElement {
	const li = document.createElement("li");
	const name = document.createElement("span");
	name.className = "name";
	name.textContent = tool.title ?? tool.name;
	if (tool.title) {
		name.append(" ");
		const code = document.createElement("code");
		code.textContent = tool.name;
		name.append(code);
	}
	if (tool.problem) {
		const why = document.createElement("span");
		why.className = "why";
		why.textContent = `Not offered: ${tool.problem}`;
		name.append(why);
	}
	// At the row's end: what the tool may do, then its "Details".
	const side = document.createElement("span");
	side.className = "tool-side";
	const open = openDetails.has(tool.name);
	const blockId = `tool-details-${index}`;
	const info = detailsButton(
		document,
		tool.name,
		tool.title ?? tool.name,
		open,
		blockId,
	);
	info.addEventListener("click", () => toggleDetails(tool.name));
	side.append(
		tool.problem
			? badge("left out")
			: tool.readOnly
				? badge("only reads")
				: canAllow
					? alwaysAllowSwitch(origin, tool, covered)
					: badge("asks first", "asks"),
		info,
	);
	li.append(name, side);
	if (open) li.append(detailsBlock(document, blockId, details.get(tool.name)));
	return li;
}

/**
 * The tool list, made anew: a keyboard user's focus goes back to the same
 * tool's switch or "Details", not to the page's body (EQ 11).
 */
function drawTools(tab: TabView | undefined, fresh = false): void {
	// Another tab or site: its tools are other tools, whatever their names.
	const of = JSON.stringify([tab?.tabId, tab?.origin]);
	if (of !== detailsOf) {
		detailsOf = of;
		openDetails.clear();
		details.clear();
	}
	const names = new Set((tab?.tools ?? []).map((t) => t.name));
	for (const name of openDetails)
		if (!names.has(name)) {
			openDetails.delete(name);
			details.delete(name);
		}
		// A state came (`fresh`): the page may have given the tool another
		// description or input under the same name, which the state does not
		// say. Asked again; what is shown stays until the answer differs.
		else if (fresh) askDetails(name);
	const active =
		document.activeElement instanceof HTMLElement &&
		document.activeElement.closest("#tools") !== null
			? document.activeElement.dataset
			: undefined;
	const focused =
		active?.["tool"] !== undefined
			? `[data-tool="${CSS.escape(active["tool"])}"]`
			: active?.["details"] !== undefined
				? `[data-details="${CSS.escape(active["details"])}"]`
				: undefined;
	$("tools").replaceChildren(
		...(tab?.tools ?? []).map((tool, index) =>
			toolItem(
				tab?.origin ?? "",
				tab?.canAllow === true,
				tab?.canAllow === true && tab.siteAllowed === true,
				tool,
				index,
			),
		),
	);
	if (focused !== undefined)
		$("tools").querySelector<HTMLElement>(focused)?.focus();
}

/** The connected AI apps: this browser's, and signed in the account's (DEC-233). */
const connectedApps = (s: PanelState) => [
	...s.grants,
	...(s.signIn?.grants ?? []),
];

function showTab(s: PanelState): void {
	// The tab AI apps work in (DEC-230): the pinned tab, else the tab in
	// front; signed in, with the group's pin in another browser, none of
	// this browser's (DEC-233): no badges, access or tools here.
	const tab = s.tab;
	const shown = targetShown(tab, s.target, connectedApps(s));
	$("own-site").hidden = !shown.ownSite;
	$("host-access").hidden = s.allSites || shown.elsewhere;
	$("allowed-all").hidden = !s.allSites || shown.elsewhere;
	// The pinned tab while another is in front: its title goes there.
	setText($("tab-title-text"), shown.goPinned ? "" : shown.title);
	$("tab-title-text").hidden = shown.goPinned;
	// Its name is the title it shows; what a click does is its description.
	const go = $("go-pinned");
	const goHadFocus = document.activeElement === go;
	setText(go, shown.goPinned ? shown.title : "");
	go.hidden = !shown.goPinned;
	// Clicked, the pinned tab is in front and the link goes: the focus it
	// had stays in the card, on the pin, not at the document's start.
	if (goHadFocus && go.hidden) $("pin").focus();
	// What the notices call the tab: "This page", or "The pinned tab" while
	// it is not the one in front (`cardSubject`, the one place).
	const subject = cardSubject(s.target);
	for (const part of document.querySelectorAll<HTMLElement>(
		"#tab-card [data-subject]",
	))
		setText(
			part,
			part.dataset["subject"] === "start" ? subject.Subject : subject.subject,
		);
	setText($("tab-host"), tab?.host ?? "");
	const count = tab?.webmcp?.tools ?? 0;
	$("tab-badges").replaceChildren(
		...(tab === undefined || tab.closed || shown.elsewhere
			? []
			: tab.webmcp === undefined
				? [badge("Not readable")]
				: count > 0
					? [badge(`${count} tool${count === 1 ? "" : "s"}`)]
					: []),
	);
	// The panel's own words for why it may not read the tab (EQ 6), with the
	// extension's icon where they ask for a click on it.
	setAccessText(
		$("tab-access"),
		tab?.noAccess !== undefined
			? noAccessText(tab.noAccess, s.allSites, subject.pinnedElsewhere)
			: (tab?.access ?? ""),
	);
	// A page with the client library (DEC-207): one quiet line, and one
	// that says so when an app is connected to it both ways.
	const library = libraryNotes(tab, s.grants, subject.subject);
	$("tab-library").hidden = !library.builtIn;
	setText($("tab-both"), library.both ?? "");
	$("tab-both").hidden = library.both === undefined;
	// No tools: what still works, and where WebMCP comes from (EQ 7). Not
	// on the AI app's own website: that tab is not the one to work in, and
	// its notice is enough to read.
	const note = shown.ownSite ? undefined : webmcpNote(tab);
	$("no-tools").hidden = note !== "no-tools";
	$("no-webmcp").hidden = note !== "no-webmcp";
	$("late-webmcp").hidden = note !== "late-webmcp";
	const allowAll = allowAllView(tab);
	// The page changed what the switch over the list is for (other tools, so
	// also on or off, or it just came): it and the switches below wait, so a
	// click meant to turn it off cannot turn on a tool the page just added.
	// Not when only the user's own click turned it: that would flicker. The
	// list that comes with a switch to another tab waits unseen.
	if (tab?.tabId !== shownTab) {
		shownTab = tab?.tabId;
		toolsRead = false;
	}
	const switched = !toolsRead;
	if (tab?.origin !== undefined) toolsRead = true;
	const allowSite = allowSiteView(tab);
	// The site too: the same tab on another site, with tools of the same
	// names, puts another site's switches under the pointer.
	const shownAs = JSON.stringify([
		allowAll.shown,
		allowAll.names,
		allowSite.shown,
		tab?.origin,
	]);
	if ((allowAll.shown || allowSite.shown) && shownAs !== allowAllShown) {
		if (switched)
			toolsQuietUntil = Math.max(toolsQuietUntil, Date.now() + allowDelayMs);
		else movedUntil = Date.now() + allowDelayMs;
		arm();
	}
	allowAllShown = shownAs;
	// "Tools" heads the list wherever there is one, and the site's switch
	// where there is none.
	$("tools-head").hidden = (tab?.tools.length ?? 0) === 0 && !allowSite.shown;
	$("allow-site-row").hidden = !allowSite.shown;
	setText($("allow-site-label"), alwaysAllowSite(tab?.host || "this site"));
	const siteButton = $("allow-site") as HTMLInputElement;
	siteButton.checked = allowSite.checked;
	siteButton.setAttribute("aria-checked", String(allowSite.checked));
	setAvailable(siteButton, Date.now() >= movedUntil);
	$("allow-tools-row").hidden = !allowAll.shown;
	const button = $("allow-tools") as HTMLInputElement;
	button.checked = allowAll.checked;
	button.setAttribute("aria-checked", String(allowAll.checked));
	button.toggleAttribute("data-covered", allowAll.covered);
	const scope = tab?.origin ?? "this site";
	// What "Always allow" does, where a switch says it.
	const switches = allowAll.shown || allowSite.shown;
	$("always-allow-note").hidden = !switches;
	setText($("always-allow-note"), switches ? alwaysAllowNote(scope) : "");
	// No tooltip (DEC-160): the line under the switch names the site and
	// "every connected AI app"; the count is the list below.
	button.setAttribute("aria-label", allowAllLabel(allowAll, scope));
	setAvailable(button, !allowAll.covered && Date.now() >= movedUntil);
	// Covered: what turns it off is named for a screen reader.
	button.setAttribute(
		"aria-describedby",
		allowAll.covered
			? "always-allow-note allow-site-label"
			: "always-allow-note",
	);
	drawTools(tab, true);
}

// --- Where AI apps work (DEC-230) ---

/**
 * Until when "Pin" takes no click: after the tab it would pin changed (the
 * user switched tabs, or another tab was unpinned) or the button moved (the
 * card above it changed), a click meant for what was there must not pin
 * this tab (ES 5). Not when the user's own click turned it, "Pin" to
 * "Unpin" and back on the same tab: that would flicker. Waiting, it has
 * the unavailable look.
 */
let pinUntil = 0;
/** The tab "Pin" would pin or the pinned tab, whether it can act, and where it sat. */
let pinAt = "";
/** "Pin this tab" can pin the tab shown, or "Unpin" can unpin. */
let pinPossible = false;
/** The same for "Pin this tab instead": it waits after it came, the tab or the pin changed. */
let insteadUntil = 0;
let insteadAt = "";

function showTarget(s: PanelState): void {
	const shown = targetShown(s.tab, s.target, connectedApps(s));
	setText($("pin-note"), shown.note);
	// Said by a region that is always there: `#target` is hidden while it
	// has nothing to say, and a region that comes with its text is not read.
	setText($("pin-status"), shown.note);
	$("front-other").hidden = shown.frontLine === undefined;
	// Nothing to say at the card's end (the AI app's own website: the
	// notice above says which tab to pin): no rule over nothing.
	$("target").hidden = shown.note === "" && shown.frontLine === undefined;
	setText($("front-line"), shown.frontLine ?? "");
	const pin = $("pin");
	// Named for what a click does (owner, 2026-11-28), so not a pressed
	// toggle ("Unpin, pressed" says the opposite); the icon follows
	// `data-pinned`, and the line under the title says the state, so nothing
	// is in the tooltip alone.
	pin.setAttribute("data-pinned", String(shown.pinned));
	if (pin.getAttribute("aria-label") !== shown.pinLabel) {
		pin.setAttribute("aria-label", shown.pinLabel);
		pin.title = shown.pinLabel;
	}
	setText($("pin-state"), shown.stateLine);
	pinPossible = shown.pinned || shown.canPin;
	const now = Date.now();
	const at = JSON.stringify([
		s.target?.pinned?.tabId ?? s.tab?.tabId,
		pinPossible,
		pin.offsetTop,
	]);
	if (at !== pinAt) {
		pinAt = at;
		if (shown.canPin) pinUntil = now + allowDelayMs;
	}
	setAvailable(pin, pinPossible && now >= Math.max(movedUntil, pinUntil));
	const instead = $("pin-instead");
	instead.hidden = !shown.instead;
	const insteadIs = JSON.stringify([
		shown.instead,
		s.target?.pinned?.tabId,
		s.target?.front?.tabId,
		instead.offsetTop,
	]);
	if (insteadIs !== insteadAt) {
		insteadAt = insteadIs;
		if (shown.instead) insteadUntil = now + allowDelayMs;
	}
	setAvailable(instead, now >= Math.max(movedUntil, insteadUntil));
}

/**
 * What the sign-in's buttons send: in Firefox, a sign-in asks for the data
 * it sends first (`askBeforeSignIn`).
 */
const sendSignIn = FIREFOX
	? askBeforeSignIn(send, (permissions) =>
			(
				globalThis as unknown as {
					browser: { permissions: { request: RequestDataCollection } };
				}
			).browser.permissions.request(permissions),
		)
	: send;

/** The sign-in under "Connect your AI app", and "Your browsers" (DEC-233). */
const account = accountPanel(
	{
		card: $("account"),
		signInBox: $("sign-in-box"),
		way: $("pairing-account"),
		wayAll: $("way-all"),
		wayThis: $("way-this"),
		code: $("pairing-code"),
		codeInstead: $("code-instead"),
		codeInsteadButton: $("code-instead-button"),
		codeIntro: $("code-intro"),
		pairingGroup: $("pairing-group"),
		signInProblem: $("sign-in-problem"),
		signIn: $("sign-in"),
		pending: $("sign-in-pending"),
		signedIn: $("signed-in"),
		addressNote: $("address-note"),
		legacy: $("legacy"),
		legacyNote: $("legacy-note"),
		signInAgain: $<HTMLButtonElement>("sign-in-again"),
		legacyPending: $("legacy-pending"),
		noticeBox: $("account-notice-box"),
		notice: $("account-notice"),
		noticeOk: $("account-notice-ok"),
		problem: $("account-problem"),
		members: $("members"),
		membersNote: $("members-note"),
		off: $("account-off"),
		signOut: $("sign-out"),
	},
	(command) => sendSignIn(command),
	{
		quiet,
		waitMs: allowDelayMs,
		pairingShown: () => !$("pairing").hidden,
		resized: () => checkPositions(),
	},
);

/** Settings > Auto-connect (iteration 55). */
const autoConnect = autoConnectPanel(
	{
		box: $("auto-connect"),
		what: $("auto-connect-what"),
		who: $("auto-connect-who"),
		again: $("auto-connect-again"),
		signIn: $<HTMLButtonElement>("auto-connect-sign-in"),
		signingIn: $("auto-connect-signing-in"),
		trusts: $("trusts"),
		trustsNote: $("trusts-note"),
		operator: $("operator-issuers"),
		form: $<HTMLFormElement>("trust-form"),
		field: $<HTMLInputElement>("trust-issuer"),
		hint: $("trust-hint"),
		confirm: $("trust-confirm"),
		confirmText: $("trust-confirm-text"),
		confirmUrl: $("trust-confirm-url"),
		confirmNote: $("trust-confirm-note"),
		allow: $<HTMLButtonElement>("trust-allow"),
		cancel: $("trust-cancel"),
		pending: $("trust-pending"),
		problem: $("trust-problem"),
	},
	(command) => sendSignIn(command),
	{ quiet, waitMs: allowDelayMs, resized: () => checkPositions() },
);

/** The "Fill in the code for me" switch under "Connect your AI app" (DEC-203, DEC-210). */
const fill = fillPanel(
	{
		box: $("fill"),
		text: $("fill-text"),
		label: $("fill-label"),
		toggle: $("fill-switch") as HTMLInputElement,
		always: $("fill-always"),
		alwaysList: $("fill-always-list"),
	},
	(on, id) => send({ type: "set-fill", on, id }),
	(text) => problem(text),
	(host) => send({ type: "forget-fill-host", host }),
);

/** Browser control for the tab's site, and its sites in Settings (iteration 57). */
const browserControl = controlPanel(
	{
		box: $("control"),
		toggle: $("control-switch") as HTMLInputElement,
		label: $("control-label"),
		text: $("control-text"),
		blocked: $("control-blocked"),
		prompt: $("control-prompt"),
		money: $("control-money"),
		on: $("control-on"),
		every: $("control-every") as HTMLInputElement,
		picture: $("control-picture"),
		pictureText: $("control-picture-text"),
		pictureButton: $("control-picture-allow") as HTMLButtonElement,
		note: $("control-new"),
		lost: $("control-lost"),
		sites: $("control-sites"),
		sitesList: $("control-sites-list"),
		policy: $("control-policy"),
	},
	(command) => send(command),
	(text) => problem(text),
);

/** The last fill without a question (DEC-213): never silent. */
function showFillNotice(s: PanelState): void {
	const notice = $("fill-notice");
	notice.hidden = s.fillNotice === undefined;
	setText(notice, s.fillNotice?.text ?? "");
}

/**
 * The relay address in the settings: the user's, to change; or the one the
 * organization set (DEC-238), fixed, valid or not, with a note that says so.
 */
function showRelay(s: PanelState, before: PanelState | undefined): void {
	const shown = s.managedRelay?.relay ?? s.relay;
	const input = $("relay") as HTMLInputElement;
	const managed = s.managedRelay !== undefined;
	// Set by the organization: always its address, never a draft of the
	// user's left in the field (also one equal to the address before).
	if (managed || shown !== (before?.managedRelay?.relay ?? before?.relay))
		input.value = shown;
	input.readOnly = managed;
	toggleDescribed(input, "relay-managed", managed);
	$("relay-save").hidden = managed;
	$("relay-managed").hidden = !managed;
	if (managed) $("relay-problem").hidden = true;
	// No AI access while the organization's address is not valid: the
	// controls that would connect take no click and point to the problem
	// line, which says why. `aria-disabled`, not `disabled`: they keep
	// their place in the keyboard's order, so the reason can be heard.
	const blocked = isBlocked(s);
	for (const id of ["ai-switch", "connect", "disconnect-all"]) {
		const control = $(id);
		if (blocked) control.setAttribute("aria-disabled", "true");
		else control.removeAttribute("aria-disabled");
		toggleDescribed(control, "problem", blocked);
	}
}

/** The organization's relay address is not valid: nothing connects. */
const isBlocked = (s: PanelState | undefined) =>
	s?.managedRelay?.problem !== undefined;

/** Add or take away `id` in `element`'s `aria-describedby`, keeping the rest. */
function toggleDescribed(element: HTMLElement, id: string, on: boolean): void {
	const ids = (element.getAttribute("aria-describedby") ?? "")
		.split(/\s+/)
		.filter((one) => one !== "" && one !== id);
	if (on) ids.push(id);
	if (ids.length > 0) element.setAttribute("aria-describedby", ids.join(" "));
	else element.removeAttribute("aria-describedby");
}

function show(s: PanelState): void {
	const before = state;
	state = s;
	showRelay(s, before);
	showing = true;
	try {
		showConnection(s);
		showCallCount();
		showFillNotice(s);
		fill.show(s);
		browserControl.show(s);
		account.show(s);
		autoConnect.show(s);
		showQuestions(s.questions, s.expired);
		showTab(s);
		showTarget(s);
	} finally {
		showing = false;
	}
	checkPositions();
}

/** A state is being drawn: what moved is looked at once it is all drawn. */
let showing = false;
/** Where the tool list was: the tab shown, the list's and its head's places. */
let toolsAt: { tab: number | undefined; at: string } | undefined;

/**
 * What moved under the pointer, after a state or a change of the panel's
 * own (an armed button's longer label, a rename's field, "Your browsers"
 * above the card): the tools' switches wait when their list moved with the
 * same tab shown (the cards above it change height by themselves: a browser
 * joined, a notice came), as the pin and "Pin this tab instead" do for
 * their own places (`showTarget`). A list that came, or the tab's other
 * list, waits in `showTab`; a switch's own click moves nothing.
 */
function checkPositions(): void {
	if (showing || state === undefined) return;
	showTarget(state);
	const list = $("tools");
	const now =
		list.children.length === 0
			? undefined
			: {
					tab: shownTab,
					at: JSON.stringify([list.offsetTop, $("tools-head").offsetTop]),
				};
	if (
		now !== undefined &&
		toolsAt !== undefined &&
		now.tab === toolsAt.tab &&
		now.at !== toolsAt.at
	) {
		movedUntil = Date.now() + allowDelayMs;
		arm();
	}
	toolsAt = now;
}

// --- Controls ---

/**
 * A problem of the panel's own (Chrome refused a permission, the extension
 * was reloaded): in an element of its own, which the worker's states do not
 * overwrite (EQ 16).
 */
function problem(text: string): void {
	$("local-problem").hidden = false;
	setText($("local-problem"), text);
}

/**
 * What a Copy in the pairing box did, for screen readers (outside "How do I
 * add it?", which may be closed). Seen, the button says it ("Copied", in
 * the width it keeps): a line that came and went would move what is under
 * it while the pointer is there. Only a refused Copy shows the line.
 */
let copyStatusTimer: ReturnType<typeof setTimeout> | undefined;
function copyStatus(message: string): void {
	const status = $("copy-status");
	status.textContent = message;
	// The clipboard refused and the text is selected in place: everyone
	// needs to know to copy it by hand, so the line shows while it says so
	// (it follows the user's own click; rare).
	status.className = message === SELECTED ? "muted small" : "visually-hidden";
	clearTimeout(copyStatusTimer);
	copyStatusTimer = setTimeout(() => {
		status.textContent = "";
		status.className = "visually-hidden";
	}, 5000);
}

/**
 * Copy `text` (shown in `shown`). The clipboard refused (the panel not
 * focused, say): the text is selected where it is, to copy by hand, as for
 * the setup commands; the states that follow leave it alone (EQ 16).
 */
function copy(
	button: HTMLElement,
	shown: HTMLElement,
	text: string | undefined,
	noun: string,
): void {
	if (text === undefined) return;
	copyText(
		button,
		text,
		() => {
			document.getSelection()?.selectAllChildren(shown);
			copyStatus(SELECTED);
		},
		noun,
		copyStatus,
	);
}

function addApp(on: boolean): void {
	addingApp = on;
	if (!state) return;
	showConnection(state);
	// The sign-in's box comes and goes with "Connect your AI app", and its
	// buttons wait after they came (ES 5).
	account.show(state);
	checkPositions();
}

$("connect").addEventListener("click", () => {
	if (!isBlocked(state)) send({ type: "connect" });
});

// While the organization's address is not valid the switch does not flip
// (`aria-disabled`; the worker refuses "connect" too).
$("ai-switch").addEventListener("click", (event) => {
	if (isBlocked(state)) event.preventDefault();
});

$("ai-switch").addEventListener("change", () => {
	const intent: SwitchIntent = {
		on: ($("ai-switch") as HTMLInputElement).checked,
		until: Date.now() + SWITCH_WAIT_MS,
	};
	switchIntent = intent;
	// No state may follow (a connect that failed at once): the switch shows
	// the state again once the wait is over, not the flip for ever.
	switchExpiry(
		intent,
		() => switchIntent,
		() => {
			if (state) showConnection(state);
			else {
				switchIntent = undefined;
				($("ai-switch") as HTMLInputElement).checked = false;
				$("ai-switch").setAttribute("aria-checked", "false");
			}
		},
	);
	addingApp = false;
	send({
		type: ($("ai-switch") as HTMLInputElement).checked ? "connect" : "stop",
	});
});

$("add-app").addEventListener("click", () => addApp(true));
$("pair-done").addEventListener("click", () => addApp(false));

$("disconnect-all").addEventListener("click", () => {
	// It connects to the relay: not while the organization's address is not
	// valid (the worker refuses it too).
	if (isBlocked(state)) return;
	if (
		state !== undefined &&
		disconnectAllNote(state) !== "" &&
		!disconnectAllArmed
	) {
		disconnectAllArmed = true;
		$("disconnect-all-note").hidden = false;
		$("disconnect-all").toggleAttribute("data-armed", true);
		checkPositions();
		return;
	}
	disconnectAllArmed = false;
	$("disconnect-all").toggleAttribute("data-armed", false);
	send({ type: "disconnect-all" });
});
$("replaced-disconnect-all").addEventListener("click", () =>
	send({ type: "disconnect-all" }),
);

// The icon of the two Copy buttons of the page (setup.ts makes its own).
copyButton($("copy"), "address");
copyButton($("copy-code"), "code");
$("copy").addEventListener("click", () =>
	copy($("copy"), $("address"), state?.address, "address"),
);
$("copy-code").addEventListener("click", () =>
	copy($("copy-code"), $("code"), state?.code, "code"),
);

$("allow-site").addEventListener("click", (event) => {
	const button = $("allow-site") as HTMLInputElement;
	const tab = state?.tab;
	const view = allowSiteView(tab);
	if (
		isUnavailable(button) ||
		toolsQuiet() ||
		!view.shown ||
		tab?.origin === undefined
	) {
		event.preventDefault();
		return;
	}
	send({ type: "set-allowed-site", origin: tab.origin, on: !view.checked });
});

$("allow-tools").addEventListener("click", (event) => {
	const button = $("allow-tools") as HTMLInputElement;
	const tab = state?.tab;
	const view = allowAllView(tab);
	if (
		isUnavailable(button) ||
		toolsQuiet() ||
		!view.shown ||
		tab?.origin === undefined
	) {
		event.preventDefault();
		return;
	}
	send({
		type: "set-allowed-all",
		origin: tab.origin,
		names: view.names,
		on: view.on,
	});
});

// The pin toggle: "Pin this tab" pins the tab shown, "Unpin" unpins. During
// the wait after it moved or the tab changed, and where it cannot pin, a
// click does nothing.
$("pin").addEventListener("click", () => {
	if (isUnavailable($("pin")) || quiet() || state === undefined) return;
	const shown = targetShown(state.tab, state.target);
	const tabId = state.tab?.tabId;
	if (shown.pinned) send({ type: "unpin" });
	else if (shown.canPin && tabId !== undefined) send({ type: "pin", tabId });
});

// The pinned tab's title, while another tab is in front: the worker brings
// the pinned tab to the front (it acts only on the pin it has then).
$("go-pinned").addEventListener("click", () => {
	if (quiet() || state?.target?.pinned === undefined) return;
	send({ type: "show-pinned" });
});

$("pin-instead").addEventListener("click", () => {
	// The tab in front, not the pinned one the card shows.
	const tabId = state?.target?.front?.tabId;
	if (isUnavailable($("pin-instead")) || quiet() || tabId === undefined) return;
	send({ type: "pin", tabId });
});

$("allow-all").addEventListener("click", () => {
	$("local-problem").hidden = true;
	// From the click: the browser asks the user. The worker hears of the
	// change. `<all_urls>`, which pictures need too (DEC-244).
	chrome.permissions
		.request(EVERYWHERE)
		.catch((error: unknown) => problem(String(error)));
});

$("disallow-all").addEventListener("click", () => {
	$("local-problem").hidden = true;
	// Every grant of all sites held: `<all_urls>`, and the one of the
	// versions before it.
	chrome.permissions
		.getAll()
		.then(({ origins }) =>
			chrome.permissions.remove(allSitesToRemove(origins ?? [])),
		)
		.catch((error: unknown) => problem(String(error)));
});

$("relay-form").addEventListener("submit", (event) => {
	event.preventDefault();
	// The organization's address is fixed (the worker refuses it too).
	if (state?.managedRelay !== undefined) return;
	const value = ($("relay") as HTMLInputElement).value.trim();
	const why = relayProblem(value);
	$("relay-problem").hidden = why === undefined;
	$("relay-problem").textContent = why ?? "";
	if (why !== undefined || value === state?.relay) return;
	addApp(false);
	send({ type: "set-relay", relay: value });
});

connect();
