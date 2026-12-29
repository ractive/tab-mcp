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
	type Answer,
	CONNECT_EVENT,
	type GrantView,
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
import { allText, CallsView, SHORT_CALLS } from "./calls.ts";
import {
	allowDelayMs,
	allowSiteView,
	alwaysAllowSite,
	appDetails,
	appNames,
	bothNames,
	cardView,
	confirms,
	disconnectAllLabel,
	disconnectAllNote,
	ICON_AFTER,
	introText,
	libraryNotes,
	movedDelayMs,
	noAccessText,
	ownName,
	SWITCH_WAIT_MS,
	type SwitchIntent,
	switchExpiry,
	switchShown,
	toolRowView,
	toolsNote,
	toolsTitle,
	toolsValue,
	waitForMouse,
	webmcpNote,
} from "./card.ts";
import { controlPanel, DOCK_NOTE, DOCK_NOTE_NEVER_ASK } from "./control.ts";
import { fillPanel } from "./fill.ts";
import { Glow } from "./glow.ts";
import { Liveness } from "./liveness.ts";
import { neverAskPanel } from "./never-ask.ts";
import {
	expiredText,
	isUnavailable,
	questionAnnouncement,
	questionCard,
	setAvailable,
	setReady,
	updateCountdowns,
} from "./question.ts";
import { focusKeeper, RowRename } from "./rename.ts";
import { copyButton, copyText, SELECTED, setupSteps } from "./setup.ts";
import { SURE, steadyLabel } from "./steady.ts";
import { cardSubject, targetShown, where } from "./target.ts";
import { detailsBlock, detailsButton, setDetails } from "./tool-info.ts";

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

$("focus-hint").textContent =
	`Move the mouse into the ${PANEL}, or click into it, to answer.`;
// The button's label in one place (`allSitesButton`).
$("allow-all").textContent = allSitesButton;
$("allow-all-settings").textContent = allSitesButton;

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
const ownWindow = await chrome.windows.getCurrent();
const windowId = served ?? ownWindow.id;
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
	// The last calls are always in sight (iteration 61): the list, and its
	// changes, come from the worker while the panel is open; a restarted
	// worker's list is its own (empty).
	send({ type: "calls", open: true });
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
	else if (step === "reconnect") reconnect();
}

/** Give up on the port and open another; without one, that is under way. */
function reconnect(): void {
	const dead = port;
	if (dead === undefined) return;
	abandoned.add(dead);
	port = undefined;
	try {
		dead.disconnect();
	} catch {
		// Gone already.
	}
	connect();
}
// Firefox: a worker that started again has no port of this panel.
addEventListener(CONNECT_EVENT, reconnect);
setInterval(() => checkPort(), 1_000);
document.addEventListener("visibilitychange", () => checkPort(true));

// --- Recent activity (DEC-226) ---

/** The whole list is shown ("All N" clicked), not the last `SHORT_CALLS`. */
let allCalls = false;
const calls = new CallsView($("calls-list"), $("calls-empty"), {
	drawn: () => showCallCount(),
});

/** "All N" (or "Fewer"), and the note that comes with the whole list. */
function showCallCount(): void {
	const count = calls.count;
	const button = $("calls-all");
	setText(button, allText(count, allCalls));
	button.hidden = count <= SHORT_CALLS && !allCalls;
	button.setAttribute("aria-expanded", String(allCalls));
	$("calls-list").toggleAttribute("data-short", !allCalls);
	$("calls-note").hidden = !allCalls;
	setText($("calls-value"), count === 0 ? "None yet" : String(count));
}

$("calls-all").addEventListener("click", () => {
	allCalls = !allCalls;
	showCallCount();
});

// Open until the user closes it, and then closed also the next time the panel
// opens. Only that is kept, nothing of the calls.
const CALLS_CLOSED = "recent-activity-closed";
/**
 * The panel's `localStorage`, if the browser gives it one: Firefox gives
 * `null` with `dom.storage.enabled` off, and reading it may throw. Without it
 * the fold is open each time; the panel must not end here, before it connects.
 */
function kept<T>(use: (storage: Storage) => T): T | undefined {
	try {
		return use(localStorage);
	} catch {
		return undefined;
	}
}
$<HTMLDetailsElement>("calls").open =
	(kept((s) => s.getItem(CALLS_CLOSED)) ?? null) === null;
$("calls").addEventListener("toggle", () => {
	const { open } = $<HTMLDetailsElement>("calls");
	kept((s) =>
		open ? s.removeItem(CALLS_CLOSED) : s.setItem(CALLS_CLOSED, "1"),
	);
});
showCallCount();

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
	const usual = auto !== undefined ? "Stop auto-connect" : "Disconnect";
	button.textContent = usual;
	if (stopping) steadyLabel(button, "Stopping…", usual);
	else if (armed) {
		steadyLabel(button, SURE, usual);
		button.setAttribute(
			"aria-label",
			`${
				group && auto === undefined
					? "Disconnect from all your browsers"
					: usual
			}: ${bothNames(grant)}? Click again`,
		);
	}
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

const appRename = new RowRename($("grants"), () => {
	if (state) showConnection(state);
});

/**
 * An AI app's row. It says the state (a green dot: connected); the buttons
 * act. The same two lines in every row: the dot and the name, then, small,
 * its host and what else tells it from another. A name the user gave comes
 * first and the app's own then stands before the host, so that a name never
 * hides which app it is.
 */
function appRow(
	s: PanelState,
	grant: GrantView,
	group: boolean,
	disconnect: boolean,
): HTMLElement {
	const li = document.createElement("li");
	const app = document.createElement("span");
	app.className = "app stacked";
	const dot = document.createElement("span");
	// Green only while connected: off, connecting or retrying the
	// apps keep their access but cannot reach the tab now.
	dot.className = s.status === "on" ? "dot on" : "dot";
	dot.setAttribute("aria-hidden", "true");
	const name = document.createElement("span");
	name.className = "app-name";
	name.textContent = grant.label ?? ownName(grant);
	app.append(dot, name);
	const where = appDetails(grant, group);
	if (where !== "") {
		const host = document.createElement("span");
		host.className = "host";
		host.textContent = where;
		app.append(" ", host);
	}
	li.append(app);
	// Both go through the relay: only while connected (EQ 8).
	if (!disconnect) return li;
	const button = disconnectButton(grant, group);
	if (s.renameApps !== true) {
		li.append(button);
		return li;
	}
	const actions = document.createElement("span");
	actions.className = "member-buttons";
	actions.append(appRename.button(grant.grantId, li, "renameApp"), button);
	li.append(actions);
	return li;
}

function showConnection(s: PanelState): void {
	glow.update(s);
	// Adding another app ends with the connection, or once none is paired.
	if (s.status !== "on") addingApp = false;
	const view = cardView(s, addingApp);
	$("state").dataset["state"] = s.status;
	// Always in sight in the bar (iteration 61): it names the AI apps.
	setText($("state-text"), view.stateText);
	$("intro").hidden = !view.intro;
	$("stays").hidden = !view.intro;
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
	$("connect-row").hidden = !view.turnOn;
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
	const refocus = focusKeeper($("grants"));
	// One list: the AI apps connected to this browser, then those connected
	// to all the browsers of its account (DEC-233), marked so.
	const listed = [
		...s.grants.map((grant) => ({ grant, group: false })),
		...(s.signIn?.grants ?? []).map((grant) => ({ grant, group: true })),
	];
	// The fold's line says who is connected without being opened.
	setText(
		$("apps-value"),
		listed.length === 0
			? "None yet"
			: appNames(listed.map(({ grant }) => grant)),
	);
	$("apps-none").hidden = listed.length > 0 || view.addApp;
	appRename.show(
		listed.map(({ grant, group }) => ({
			id: grant.grantId,
			name: grant.label ?? ownName(grant),
			placeholder: ownName(grant),
			save: (typed) => {
				// Its own name typed out is no name of the user's.
				const label = typed === ownName(grant) ? "" : typed;
				if (label !== (grant.label ?? ""))
					send({ type: "rename-app", grantId: grant.grantId, label });
			},
			row: () => appRow(s, grant, group, view.disconnect),
		})),
	);
	refocus();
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
/** From when on the pointer over the panel counts, if it is there (`cameIn`, DEC-253). */
let pointedFrom: number | undefined;
/** Whether the panel's own window was the last to come to the front, and when one last did. */
let ownFront = ownWindow.focused === true;
let frontAt = -Infinity;
/** Since when the panel has been on screen, if it is: a question shows from then on. */
let visibleSince: number | undefined;
const cards = new Map<
	string,
	{
		card: HTMLElement;
		/** Before then its Allow takes no click: it just came, or moved. */
		waitsUntil: number;
		question: QuestionSummary;
	}
>();
/** Each question's arguments, sent once before the state that lists it. */
const args = new Map<string, string>();
/** How long the notice of a question nobody answered stays, unless dismissed (EQ 13). */
const NOTICE_MS = 15_000;

/**
 * Until when the panel's controls that allow something take no click after
 * its layout moved under the pointer (a notice at the top came or went, the
 * button over the list changed): a click meant for what was there must not
 * land on "Always allow all tools on <host>" or an "Offer" switch that
 * came there instead (ES 5). Shown: they wait in the disabled look.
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
 * Until when the tools' switches and the controls under the list ignore a
 * click, unseen, after the user's own click on a tool's "Details" moved
 * them: greyed for the wait, every switch looked as if it went off and on
 * again (owner, 2026-12-22; DEC-228). Not the card's controls over the list
 * ("Unpin"): they did not move.
 */
let rowsQuietUntil = 0;
const rowsQuiet = (): boolean => quiet() || Date.now() < rowsQuietUntil;
/**
 * How long a move of the list counts as made by the user's last click in the
 * panel, which the worker answers with a state (a level's texts): the tools'
 * switches then wait unseen. Only they: a button that looks ready and takes
 * no click is worse than one that greys, and none looks like a switch.
 */
const OWN_MS = 1500;
let ownUntil = 0;
function ownClick(): void {
	ownUntil = Date.now() + OWN_MS;
}
// A key that presses a control is a click too.
document.addEventListener("click", ownClick, true);
/**
 * Until when the tools' switches ignore a click, unseen, after the list
 * came with a switch to another tab (DEC-228). Only theirs: "Unpin" and the
 * other buttons of the card did not move or change their meaning with it,
 * and a wait that does not show would drop their click while they look
 * ready ("I clicked Unpin and nothing happened": the click came between the
 * pin's own wait and this one's end).
 */
let toolsQuietUntil = 0;
const toolsQuiet = (): boolean => rowsQuiet() || Date.now() < toolsQuietUntil;
/** The switches over and in the tool list as last shown: the tools, the site. */
let switchesShown = "";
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
		// Every question left moved up in the dialog: it waits again.
		questionsMoved();
	}
	for (const q of questions)
		if (!cards.has(q.id)) {
			const card = questionCard(
				{ ...q, args: args.get(q.id) ?? "" },
				(answer) => answerQuestion(q, answer, card),
			);
			// Above the focus hint, which then comes and goes under the
			// questions and moves none of their buttons.
			$("focus-hint").before(card);
			cards.set(q.id, {
				card,
				waitsUntil: Date.now() + allowDelayMs,
				question: q,
			});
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

/**
 * Send a question's answer. A site's question (iteration 61) whose answer
 * needs the browser's access asks the browser first, from the click: the
 * answer goes once it is given; declined, the card says so and waits on.
 */
function answerQuestion(
	q: QuestionSummary,
	answer: Answer,
	card: HTMLElement,
): void {
	const grant = q.access?.grant;
	if (grant === undefined || answer === "deny" || q.origin === undefined) {
		send({ type: "answer", id: q.id, answer });
		return;
	}
	const declined = card.querySelector<HTMLElement>(".access-declined");
	const asked = grant === "all" ? EVERYWHERE : { origins: [`${q.origin}/*`] };
	chrome.permissions.request(asked).then(
		(given) => {
			// The question ran out or its call ended while the browser asked:
			// nothing takes the access now, so it goes back (review of PR 348).
			if (given && !cards.has(q.id))
				chrome.permissions.remove(asked).catch(() => false);
			else if (given) send({ type: "answer", id: q.id, answer });
			else if (declined) declined.hidden = false;
		},
		(error: unknown) => problem(String(error)),
	);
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
		quietUntil = Date.now() + movedDelayMs;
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
		quietUntil = Math.max(quietUntil, Date.now() + movedDelayMs);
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
	dismiss.className = "small";
	dismiss.textContent = "OK";
	dismiss.setAttribute("aria-label", "Dismiss");
	notice.append(text, dismiss);
	announce(text.textContent);
	const remove = () => {
		if (!notice.isConnected) return;
		const inDialog = notice.parentElement?.id === "questions";
		notice.remove();
		// In the dialog the questions below it moved up: they wait again. At
		// the top it floats over the panel: nothing moves.
		if (inDialog) {
			questionsMoved();
			arm();
		}
	};
	dismiss.addEventListener("click", remove);
	setTimeout(remove, NOTICE_MS);
	return notice;
}

/** The questions moved in the dialog, perhaps under the pointer: each waits as whatever moved. */
function questionsMoved(): void {
	const until = Date.now() + movedDelayMs;
	for (const entry of cards.values()) entry.waitsUntil = until;
}

/** When `arm` last looked: a wait that ended after that is still to be seen. */
let armedAt = 0;

/**
 * Allow counts once its question has been on screen for allowDelayMs and the user
 * is at the panel: the pointer over it (`cameIn` says from when on), or the
 * focus in it for as long, so that no click is needed only to bring the focus
 * (DEC-253). Leaving it starts again.
 */
function arm(): void {
	const now = Date.now();
	armedAt = now;
	const visible = document.visibilityState === "visible";
	if (visible && document.hasFocus()) focusedSince ??= now;
	else focusedSince = undefined;
	if (visible) visibleSince ??= now;
	else visibleSince = pointedFrom = undefined;
	const from = Math.min(
		(focusedSince ?? Infinity) + allowDelayMs,
		pointedFrom ?? Infinity,
	);
	const seen = (visibleSince ?? Infinity) + allowDelayMs;
	for (const { card, waitsUntil } of cards.values())
		setReady(card, now >= Math.max(waitsUntil, seen, from));
	updateCountdowns($("questions"), now);
	// Why Allow waits while the user is elsewhere (the page, the AI app).
	$("focus-hint").hidden = cards.size === 0 || from !== Infinity;
	// `aria-disabled`, not `disabled`: a focused control keeps its focus and
	// its place in the tab order during the wait (EQ 11).
	for (const control of document.querySelectorAll<HTMLElement>(
		"input.offer, #allow-site",
	))
		setAvailable(control, now >= movedUntil);
	setAvailable($("pin"), pinPossible && now >= Math.max(movedUntil, pinUntil));
	setAvailable($("pin-instead"), now >= Math.max(movedUntil, insteadUntil));
	account.arm(now, movedUntil);
	neverAsk.arm(now, from, ($("questions") as HTMLDialogElement).open);
	autoConnect.arm(now, movedUntil);
	// The quiet after the dialog, or the tools' after a switch or a click on
	// "Details", for the end-to-end tests: no look.
	document.body.toggleAttribute(
		"data-quiet",
		now < Math.max(quietUntil, rowsQuietUntil, toolsQuietUntil),
	);
}

// Until a look after the last wait's end, however late the browser runs this
// (a busy machine, a panel out of sight): else its button stays dead.
setInterval(() => {
	if (
		cards.size > 0 ||
		neverAsk.open ||
		armedAt <
			Math.max(
				movedUntil,
				quietUntil,
				rowsQuietUntil,
				toolsQuietUntil,
				pinUntil,
				insteadUntil,
				account.until(),
				autoConnect.until(),
			)
	)
		arm();
}, 100);
for (const type of ["focus", "blur", "visibilitychange"])
	window.addEventListener(type, arm);

/** How far inside the panel a pointer that came over its edge shows up first. */
const EDGE_PX = 64;

/** What takes a click: a mouse first seen on one is not on its way in. */
const CONTROLS = "button, input, label, summary, select, a";

/**
 * Whether the mouse came into the panel over its edge, on its way to
 * something: its first move is near the edge, and on no control. Else it
 * may have been there before, under something that covered the panel (a page's
 * window that closed), and its next click may be meant for that. So also while
 * another window is in front: a page can move its window off the panel without
 * a word from the browser.
 */
function cameIn(e: PointerEvent): boolean {
	if (!ownFront) return false;
	if (e.pointerType !== "mouse") return false;
	if (e.target instanceof Element && e.target.closest(CONTROLS)) return false;
	return (
		Math.min(
			e.clientX,
			e.clientY,
			window.innerWidth - e.clientX,
			window.innerHeight - e.clientY,
		) <= EDGE_PX
	);
}

/**
 * The mouse came in: the waits after a move are over, but for one that began
 * just now (`waitForMouse`, DEC-256). They are for a click meant for what was
 * there before, and this mouse was not in the panel then. What moves from now
 * on waits again, and the questions keep their own waits (DEC-253).
 */
function mouseEntered(now: number): void {
	movedUntil = waitForMouse(movedUntil, now);
	quietUntil = waitForMouse(quietUntil, now);
	rowsQuietUntil = waitForMouse(rowsQuietUntil, now);
	toolsQuietUntil = waitForMouse(toolsQuietUntil, now);
	pinUntil = waitForMouse(pinUntil, now);
	insteadUntil = waitForMouse(insteadUntil, now);
	account.entered(now);
	neverAsk.entered(now);
	autoConnect.entered(now);
}

/** The pointer has moved in the panel and not left it: another window's coming to the front is no leaving. */
let inside = false;

/**
 * The pointer came over the panel, or left it. Only a real move counts as
 * coming: a browser also sends `pointerover` for a pointer at rest when the
 * layout under it changes.
 */
window.addEventListener(
	"pointermove",
	(e) => {
		if (pointedFrom !== undefined) return;
		const now = Date.now();
		const came = cameIn(e);
		pointedFrom = Math.max(
			frontAt + allowDelayMs,
			now + (came ? 0 : allowDelayMs),
		);
		if (came && !inside && pointedFrom <= now) mouseEntered(now);
		inside = true;
		arm();
	},
	{ capture: true, passive: true },
);
function pointerGone(): void {
	if (pointedFrom === undefined) return;
	pointedFrom = undefined;
	arm();
}
/** A button of the pointer is down in the panel. */
let pressed = false;
window.addEventListener("pointerdown", () => (pressed = true), true);
for (const type of ["pointerup", "pointercancel"])
	window.addEventListener(type, () => (pressed = false), true);
document.documentElement.addEventListener("pointerleave", () => {
	pressed = inside = false;
	pointerGone();
});
// A page can open a window over the panel, under a pointer at rest, and close
// it at the first click of a double click: the second must not be an Allow.
// So another window in front, and this one back, both start the wait again;
// but not the press in the panel that brings its own window to the front, or
// a click on an Allow that looked ready would do nothing.
chrome.windows.onFocusChanged.addListener((front) => {
	ownFront = front === ownWindow.id;
	if (pressed) return;
	frontAt = Date.now();
	pointerGone();
});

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
 * The tool's "Offer" switch, for this site (DEC-245): on (the default), AI
 * apps get it; off, tab-mcp leaves it out, for every connected AI app. A
 * switch with a label that stays, not a badge that changes its text (EQ 9,
 * EQ 11).
 */
function offerSwitch(origin: string, tool: ToolView): HTMLElement {
	const label = document.createElement("label");
	label.className = "allow-switch";
	const input = document.createElement("input");
	input.type = "checkbox";
	input.className = "offer";
	input.setAttribute("role", "switch");
	input.checked = tool.offered;
	input.dataset["tool"] = tool.name;
	input.setAttribute("aria-label", `Offer: ${tool.title ?? tool.name}`);
	// What on and off do is a line over the list, not a tooltip (DEC-160).
	input.setAttribute("aria-describedby", "tools-note");
	setAvailable(input, Date.now() >= movedUntil);
	input.addEventListener("click", (event) => {
		// During the wait after the layout moved the click does nothing.
		if (isUnavailable(input) || toolsQuiet()) {
			event.preventDefault();
			return;
		}
		send({
			type: "set-offered",
			origin,
			name: tool.name,
			on: input.checked,
		});
	});
	const text = document.createElement("span");
	text.textContent = "Offer";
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
 * one row's switch does not turn another's. Unseen after the user's own
 * click (`own`), which says why they moved; in the disabled look when the
 * page changed the text by itself.
 */
function rowsMoved(own: boolean): void {
	const until = Date.now() + movedDelayMs;
	if (own) rowsQuietUntil = until;
	else movedUntil = until;
	arm();
}

/** Shows tool `name`'s row as `openDetails` and `details` have it, that row alone. */
function drawDetails(name: string): void {
	const button = $("tools").querySelector<HTMLElement>(
		`[data-details="${CSS.escape(name)}"]`,
	);
	const li = button?.closest("li");
	if (!button || !li) return;
	const index = [...$("tools").children].indexOf(li);
	setDetails(
		li,
		button,
		openDetails.has(name)
			? detailsBlock(document, `tool-details-${index}`, details.get(name))
			: undefined,
	);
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
	// The first answer belongs to the click that opened the block.
	const own = !details.has(name);
	details.set(name, next);
	drawDetails(name);
	rowsMoved(own);
	if (own) settlePositions();
	else checkPositions();
}

/** A click on a tool's "Details": its block opens or closes. */
function toggleDetails(name: string): void {
	if (openDetails.delete(name)) details.delete(name);
	else {
		openDetails.add(name);
		askDetails(name);
	}
	drawDetails(name);
	rowsMoved(true);
	settlePositions();
}

function toolItem(
	tab: TabView | undefined,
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
	const info = detailsButton(document, tool.name, tool.title ?? tool.name);
	info.addEventListener("click", () => toggleDetails(tool.name));
	const row = toolRowView(tab, tool, state?.neverAsk === true);
	if (row.badge) side.append(badge(row.badge.text, row.badge.kind));
	if (row.offer) side.append(offerSwitch(tab?.origin ?? "", tool));
	side.append(info);
	li.append(name, side);
	if (openDetails.has(tool.name))
		setDetails(
			li,
			info,
			detailsBlock(document, `tool-details-${index}`, details.get(tool.name)),
		);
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
		...(tab?.tools ?? []).map((tool, index) => toolItem(tab, tool, index)),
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
	// Settings' one place for access to all sites (iteration 61).
	$("allowed-all").hidden = !s.allSites;
	$("allowed-all-never").hidden = !s.allSites || s.neverAsk !== true;
	$("all-sites-give").hidden = s.allSites;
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
	// How many tools the page offers is the tools fold's line (iteration 61).
	$("tab-badges").replaceChildren(
		...(tab === undefined ||
		tab.closed ||
		shown.elsewhere ||
		tab.webmcp !== undefined
			? []
			: [badge("Not readable")]),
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
	// The first level's line says it where the levels show (iteration 61).
	$("no-tools").hidden = note !== "no-tools" || tab?.control !== undefined;
	$("no-webmcp").hidden = note !== "no-webmcp";
	$("late-webmcp").hidden = note !== "late-webmcp";
	// "Give access to all sites" in the card only where it is the way out:
	// a tab tab-mcp may not read, or whose tools did not come (iteration 61).
	$("host-access").hidden =
		s.allSites ||
		shown.elsewhere ||
		!(
			tab?.noAccess !== undefined ||
			note === "no-webmcp" ||
			note === "late-webmcp"
		);
	// The page changed what the switches are for (other tools, so also on
	// or off, or they just came): they wait, so a click meant for one
	// cannot turn another that the page just put there. Not when only the
	// user's own click turned one: that would flicker. The list that comes
	// with a switch to another tab waits unseen.
	if (tab?.tabId !== shownTab) {
		shownTab = tab?.tabId;
		toolsRead = false;
	}
	const switched = !toolsRead;
	if (tab?.origin !== undefined) toolsRead = true;
	const allowSite = allowSiteView(tab);
	const offered = (tab?.tools ?? [])
		.filter((t) => toolRowView(tab, t).offer)
		.map((t) => t.name);
	// The site too: the same tab on another site, with tools of the same
	// names, puts another site's switches under the pointer.
	const shownAs = JSON.stringify([offered, allowSite.shown, tab?.origin]);
	if ((offered.length > 0 || allowSite.shown) && shownAs !== switchesShown) {
		if (switched)
			toolsQuietUntil = Math.max(toolsQuietUntil, Date.now() + movedDelayMs);
		else movedUntil = Date.now() + movedDelayMs;
		arm();
	}
	switchesShown = shownAs;
	// The fold holds the list wherever there is one, and the site's switch
	// where there is none; its line says how many and how they run.
	const listed = tab?.tools.length ?? 0;
	$("tools-fold").hidden = listed === 0 && !allowSite.shown;
	$("tools-head").hidden = listed === 0 && !allowSite.shown;
	setText($("tools-title"), toolsTitle(listed));
	setText($("tools-value"), toolsValue(tab, s.neverAsk === true));
	$("allow-site-row").hidden = !allowSite.shown;
	setText($("allow-site-label"), alwaysAllowSite(tab?.host || "this site"));
	const siteButton = $("allow-site") as HTMLInputElement;
	siteButton.checked = allowSite.checked;
	siteButton.setAttribute("aria-checked", String(allowSite.checked));
	setAvailable(siteButton, Date.now() >= movedUntil);
	// What the switches do and when tab-mcp asks, where a switch is.
	const switches = offered.length > 0 || allowSite.shown;
	$("tools-note").hidden = !switches;
	setText(
		$("tools-note"),
		switches ? toolsNote(tab?.origin ?? "this site", s.neverAsk === true) : "",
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
/** The same for "Pin the current tab instead": it waits after it came, the tab or the pin changed. */
let insteadUntil = 0;
let insteadAt = "";

function showTarget(s: PanelState): void {
	const shown = targetShown(s.tab, s.target, connectedApps(s));
	setText($("pin-note"), shown.note);
	// Said by a region that is always there: `#target` is hidden while it
	// has nothing to say, and a region that comes with its text is not read.
	setText($("pin-status"), shown.note);
	$("front-other").hidden = shown.frontLine === undefined && !shown.instead;
	// Nothing to say at the card's end (the AI app's own website: the
	// notice above says which tab to pin): no rule over nothing.
	$("target").hidden = shown.note === "" && $("front-other").hidden;
	$("front-line").hidden = shown.frontLine === undefined;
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
	// Pin and Unpin change the sentence: the title under it stays.
	$("pin-state-box").dataset["room"] = where(s.target);
	pinPossible = shown.pinned || shown.canPin;
	const now = Date.now();
	const at = JSON.stringify([
		s.target?.pinned?.tabId ?? s.tab?.tabId,
		pinPossible,
		pin.offsetTop,
	]);
	if (at !== pinAt) {
		pinAt = at;
		if (shown.canPin) pinUntil = now + movedDelayMs;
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
		if (shown.instead) insteadUntil = now + movedDelayMs;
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
		pairingHeading: $("pairing-heading"),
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
	},
	(command) => sendSignIn(command),
	{
		quiet: rowsQuiet,
		waitMs: movedDelayMs,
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
	{
		quiet: rowsQuiet,
		waitMs: movedDelayMs,
		resized: () => checkPositions(),
	},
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
		legend: $("control-legend"),
		levels: [1, 2, 3, 4].map((n) => $<HTMLInputElement>(`control-level-${n}`)),
		lines: [1, 2, 3, 4].map((n) => $(`control-line-${n}`)),
		text: $("control-text"),
		held: $("control-held"),
		blocked: $("control-blocked"),
		prompt: $("control-prompt"),
		money: $("control-money"),
		declined: $("control-declined"),
		info: $("control-info"),
		why: $("control-why"),
		lost: $("control-lost"),
		sites: $("control-sites"),
		sitesList: $("control-sites-list"),
		policy: $("control-policy"),
	},
	(command) => {
		// Also after the browser's prompt, long after the click.
		ownClick();
		send(command);
	},
	(text) => problem(text),
);

/** "Never ask (YOLO)": its switch and warning under the levels, the strip under the bar (DEC-248). */
const neverAsk = neverAskPanel(
	{
		strip: $("never-ask-strip"),
		stripTitle: $("never-ask-on"),
		stripLine: $("never-ask-on-line"),
		off: $("never-ask-off"),
		toggle: $<HTMLInputElement>("never-ask-switch"),
		why: $("never-ask-why"),
		warning: $("never-ask-warning"),
		access: $("never-ask-access"),
		turnOn: $("never-ask-turn-on"),
		cancel: $("never-ask-cancel"),
		declined: $("never-ask-declined"),
	},
	(command) => send(command),
	{
		quiet: rowsQuiet,
		problem: (text) => problem(text),
		keepFocus: () => keepFocus(),
	},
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
		neverAsk.show(s);
		account.show(s);
		autoConnect.show(s);
		showQuestions(s.questions, s.expired);
		showTab(s);
		showTarget(s);
		showFolds(s);
		showDock(s);
	} finally {
		showing = false;
	}
	checkPositions();
}

/** Whether "Your browsers" had a notice or a problem in the last state. */
let accountAlert = false;

/**
 * The folds' lines (iteration 61), and a fold that has something to say
 * (a notice, a problem) opens: only Settings and "Recent activity" are under it.
 */
function showFolds(s: PanelState): void {
	const v = s.signIn;
	const members = v?.members?.length;
	setText(
		$("account-value"),
		v?.account === undefined
			? ""
			: members === undefined
				? v.account.displayName
				: `${members} · ${v.account.displayName}`,
	);
	const account = $<HTMLDetailsElement>("account");
	const alert =
		!account.hidden &&
		(!$("account-notice-box").hidden ||
			!$("account-problem").hidden ||
			!$("legacy").hidden);
	// Once, as the notice or problem comes: the user may close the fold again.
	if (alert && !accountAlert) account.open = true;
	accountAlert = alert;
}

/**
 * A button went with the focus on it (Stop, "Turn off" in the strip): the
 * focus stays in the panel, on the site's level, or the AI access switch.
 */
function keepFocus(): void {
	const control =
		document.querySelector<HTMLElement>(
			'input[name="control-level"]:checked',
		) ?? $("control-level-1");
	(control.offsetParent === null ? $("ai-switch") : control).focus();
}

// --- The dock (iteration 61) ---

/** The run the dock announced last ("<app> is working …"): once per run, not per call. */
let dockSaid = "";
/** The site whose run the dock's Stop ended, said once the dock goes. */
let stoppedOn: string | undefined;
/** That Stop also turned "Never ask" off. */
let stoppedNever = false;

/**
 * While an AI app runs a browser-control call: who and where, and Stop,
 * at the panel's lower edge. The tab AI apps work in first; else the first
 * other tab.
 */
function showDock(s: PanelState): void {
	const working = s.working ?? [];
	const call = working.find((w) => w.tabId === s.tab?.tabId) ?? working.at(0);
	const dock = $("dock");
	const stop = $("dock-stop");
	// Stop pressed from the keyboard: the focus stays in the tab part.
	if (call === undefined && !dock.hidden && document.activeElement === stop)
		keepFocus();
	dock.hidden = call === undefined;
	document.body.toggleAttribute("data-docked", call !== undefined);
	if (call === undefined) {
		dockSaid = "";
		// The next run is said again; a Stop, that it worked.
		setText(
			$("dock-status"),
			stoppedOn === undefined
				? ""
				: `Stopped. ${stoppedNever ? "Never ask (YOLO) is off, and browser" : "Browser"} control is off for ${stoppedOn}.`,
		);
		stoppedOn = undefined;
		stoppedNever = false;
		return;
	}
	const here = call.tabId === s.tab?.tabId;
	const title = here
		? `${call.app} is working in this tab`
		: `${call.app} is working on ${call.host}`;
	setText($("dock-title"), title);
	setText(
		$("dock-note"),
		s.neverAsk === true ? DOCK_NOTE_NEVER_ASK : DOCK_NOTE,
	);
	stop.dataset["tab"] = String(call.tabId);
	stop.dataset["host"] = call.host;
	const said = `${call.tabId} ${call.app}`;
	if (said !== dockSaid) {
		dockSaid = said;
		setText($("dock-status"), title);
	}
}

$("dock-stop").addEventListener("click", () => {
	const stop = $("dock-stop");
	const tabId = Number(stop.dataset["tab"]);
	if (!Number.isInteger(tabId)) return;
	stoppedOn = stop.dataset["host"];
	stoppedNever = state?.neverAsk === true;
	send({ type: "stop-tab", tabId });
});

/** The bar's and the dock's heights, for the scroll padding that keeps the focus out from under them. */
if (typeof ResizeObserver === "function") {
	const sizes = new ResizeObserver(() => {
		const root = document.documentElement.style;
		root.setProperty("--bar-height", `${$("bar").offsetHeight}px`);
		root.setProperty("--dock-height", `${$("dock").offsetHeight}px`);
	});
	sizes.observe($("bar"));
	sizes.observe($("dock"));
}

/** A state is being drawn: what moved is looked at once it is all drawn. */
let showing = false;
/** Where the tool list was: the tab shown, the list's and its head's places. */
let toolsAt: { tab: number | undefined; at: string } | undefined;

/** Where the list is; `undefined` while there is none, or it is folded away. */
function toolsPlace(): typeof toolsAt {
	const list = $("tools");
	if (list.children.length === 0 || !$<HTMLDetailsElement>("tools-fold").open)
		return undefined;
	return {
		tab: shownTab,
		at: JSON.stringify([list.offsetTop, $("tools-head").offsetTop]),
	};
}

/**
 * The user moved it all themselves (a fold opened or closed, a tool's
 * "Details"): where things are now is where they are, no move to wait for.
 * Else the next look, at a later click or state, would take it for one and
 * grey the switches (owner, 2026-12-22).
 */
function settlePositions(): void {
	if (showing || state === undefined) return;
	toolsAt = toolsPlace();
	account.settle();
	autoConnect.settle();
}
// `toggle` does not bubble: caught on its way down.
document.addEventListener("toggle", settlePositions, true);

/**
 * Scrolled down, a click that makes the panel shorter (a fold closed) would
 * have the browser scroll back, and the title just clicked jump down: the
 * panel keeps the height it is scrolled to, and gives it up as the user
 * scrolls up. At the top it is as high as what is in it, no more.
 */
let heldHeight = 0;
function holdHeight(): void {
	const main = document.querySelector("main");
	if (!main) return;
	heldHeight = Math.ceil(scrollY + innerHeight);
	main.style.minHeight = scrollY > 0 ? `${heldHeight}px` : "";
}
document.addEventListener("click", holdHeight, true);
addEventListener(
	"scroll",
	() => {
		if (scrollY + innerHeight < heldHeight) holdHeight();
	},
	{ passive: true },
);

/**
 * What moved under the pointer, after a state or a change of the panel's
 * own (an armed button's longer label, a rename's field, "Your browsers"
 * above the card): the tools' switches wait when their list moved with the
 * same tab shown (the cards above it change height by themselves: a browser
 * joined, a notice came), as the pin and "Pin the current tab instead" do for
 * their own places (`showTarget`). A list that came, or the tab's other
 * list, waits in `showTab`; a switch's own click moves nothing.
 */
function checkPositions(): void {
	if (showing || state === undefined) return;
	showTarget(state);
	const now = toolsPlace();
	if (
		now !== undefined &&
		toolsAt !== undefined &&
		now.tab === toolsAt.tab &&
		now.at !== toolsAt.at
	) {
		const until = Date.now() + movedDelayMs;
		if (Date.now() < ownUntil) toolsQuietUntil = until;
		else movedUntil = until;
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

// The link is near the panel's end and goes once clicked; what it opens is at
// the top, out of sight: without going there the click seemed to do nothing
// but remove the link (owner, 2026-12-22). The heading takes the focus the
// link had.
$("add-app").addEventListener("click", () => {
	addApp(true);
	const box = $($("sign-in-box").hidden ? "pairing" : "sign-in-box");
	box.scrollIntoView?.({ block: "start" });
	box.querySelector("h3")?.focus({ preventScroll: true });
});
// And back to the link, by the list the new AI app is in.
$("pair-done").addEventListener("click", () => {
	const back = addingApp;
	addApp(false);
	if (back) $("add-app").focus();
});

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

$("allow-all-settings").addEventListener("click", askAllSites);
$("allow-all").addEventListener("click", askAllSites);

function askAllSites(): void {
	$("local-problem").hidden = true;
	// From the click: the browser asks the user. The worker hears of the
	// change. `<all_urls>`, which pictures need too (DEC-244).
	chrome.permissions
		.request(EVERYWHERE)
		.catch((error: unknown) => problem(String(error)));
}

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
