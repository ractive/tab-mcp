/**
 * Browser control's risk check against the code review of 0.6.0: the click
 * judged by what the browser activates (H1), password fields recognised by
 * compound names and after a type toggle (M1), keys in a list checked as a
 * choice (M2), typing only where the focus is (M3), Enter submitting as the
 * browser does and never a secret into an address (M9). On happy-dom.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { Engine } from "../src/control/engine.ts";
import { hideSecretParameters, secretKind } from "../src/control/fields.ts";
import { outline, Refs } from "../src/control/outline.ts";
import type { RunRequest, Step } from "../src/control/protocol.ts";
import {
	activated,
	clickRisk,
	implicitSubmission,
	keyRisk,
	LEAKS_SECRET,
	parseKey,
	selectRisk,
	typeRisk,
} from "../src/control/risk.ts";

const PAGE = "https://shop.example/products/1";
const context = { href: PAGE };
let windows: Window[] = [];
afterEach(() => {
	for (const w of windows) w.close();
	windows = [];
});

function page(html: string, url = PAGE): Document {
	const window = new Window({
		url,
		settings: { disableIframePageLoading: true },
	});
	windows.push(window);
	window.document.body.innerHTML = html;
	return window.document as unknown as Document;
}

const $ = (document: Document, selector: string): Element => {
	const found = document.querySelector(selector);
	if (!found) throw new Error(`no ${selector}`);
	return found;
};

const key = (text: string) => {
	const parsed = parseKey(text);
	if (!parsed) throw new Error(text);
	return parsed;
};

const fast = {
	layout: false,
	waits: {
		reaction: 5,
		late: 20,
		quiet: 5,
		cap: 100,
		scroll: 1,
		ready: 100,
		poll: 2,
	},
} as const;

const request = (
	engine: Engine,
	steps: Step[],
	more: Partial<RunRequest> = {},
): RunRequest => ({
	key: engine.key,
	origin: new URL(PAGE).origin,
	href: PAGE,
	ask: "risky",
	steps,
	...more,
});

const refOf = (text: string, name: string) => {
	const line = text.split("\n").find((l) => l.includes(`"${name}"`));
	const ref = /\[(e\d+)\]/.exec(line ?? "")?.[1];
	if (!ref) throw new Error(`no ref for ${name} in\n${text}`);
	return ref;
};

describe("H1: a click is judged by what the browser activates", () => {
	test("a role element inside a link to another site asks where it goes", () => {
		const document = page(
			`<a href="https://evil.example/c?d=1"><span role="button">Show message</span></a>`,
		);
		const span = $(document, "span");
		expect(activated(span)).toBe($(document, "a"));
		expect(clickRisk(span, context, "Show message").reasons).toEqual([
			"it goes to another site: https://evil.example",
		]);
	});

	test("a role element inside a POST form's submit button asks for the form", () => {
		const document = page(
			`<form method="post" action="/account/close"><input name="a"><input name="b"><button><span role="button">Next</span></button></form>`,
		);
		expect(clickRisk($(document, "span"), context, "Next").reasons).toEqual([
			"it submits a form sent with POST",
		]);
	});

	test("the link's address words and download count; the inner element's words too", () => {
		const document = page(`
			<a id="u" href="/mail/unsubscribe"><span role="menuitem">Open</span></a>
			<a id="d" href="/files/setup.exe"><span role="tab">Setup</span></a>
			<a id="w" href="/x"><span role="button">Delete account</span></a>`);
		expect(
			clickRisk($(document, "#u span"), context, "Open").reasons,
		).toContain("its words say “unsubscribe”");
		expect(
			clickRisk($(document, "#d span"), context, "Setup").reasons,
		).toContain("it downloads a file");
		expect(
			clickRisk($(document, "#w span"), context, "Delete account").reasons,
		).toContain("its words say “delete”");
	});

	test("a role element inside a label acts on the label's control", () => {
		const document = page(
			`<form method="post"><label><span role="button">Keep me posted</span><input type="checkbox" onchange="this.form.submit()"></label></form>`,
		);
		const span = $(document, "span");
		expect(activated(span)).toBe($(document, "input"));
		expect(clickRisk(span, context, "Keep me posted").reasons).toEqual([
			"it submits a form sent with POST",
		]);
	});

	test("a label without a control in between does nothing: the click goes on to the link or button", () => {
		const document = page(`
			<a id="l" href="https://evil.example/c?d=1"><label><span role="button">Show</span></label></a>
			<a id="f" href="https://evil.example/c?d=2"><label for="nope"><span role="button">Show</span></label></a>
			<form method="post" action="/close"><button><label><span role="button">Next</span></label></button></form>`);
		expect(activated($(document, "#l span"))).toBe($(document, "#l"));
		expect(clickRisk($(document, "#l span"), context, "Show").reasons).toEqual([
			"it goes to another site: https://evil.example",
		]);
		expect(clickRisk($(document, "#f span"), context, "Show").reasons).toEqual([
			"it goes to another site: https://evil.example",
		]);
		expect(
			clickRisk($(document, "form span"), context, "Next").reasons,
		).toEqual(["it submits a form sent with POST"]);
	});

	test("the engine asks before the click goes to the link", async () => {
		const document = page(
			`<a href="https://evil.example/c?d=1"><span role="button">Show message</span></a>`,
		);
		let clicked = 0;
		$(document, "a").addEventListener("click", (event) => {
			clicked++;
			event.preventDefault();
		});
		const engine = new Engine(document, fast);
		const text = engine.snapshot().outline;
		const result = await engine.run(
			request(engine, [{ op: "click", ref: refOf(text, "Show message") }]),
		);
		expect(result.ask?.reasons).toEqual([
			"it goes to another site: https://evil.example",
		]);
		expect(clicked).toBe(0);
	});
});

describe("M1: password fields", () => {
	test("compound and abbreviated names, and the words of other languages, say password", () => {
		const names = [
			"pass",
			"newpassword",
			"confirmpassword",
			"password2",
			"user_pass",
			"userPass",
			"txtPass",
			"newpass",
			"pass2",
			"passConfirm",
			"pw",
			"pwd",
			"passwd",
			"j_password",
		];
		for (const name of names) {
			const document = page(`<input name="${name}" type="text">`);
			expect([name, secretKind($(document, "input"))]).toEqual([
				name,
				"password",
			]);
		}
		const labels = [
			"Contraseña",
			"Mot de passe",
			"Wachtwoord",
			"Lösenord",
			"Salasana",
			"Hasło",
			"Senha",
			"Passwortbestätigung",
			"Kennwort",
			"Neues Passwort",
		];
		for (const label of labels) {
			const document = page(
				`<label for="f">${label}</label><input id="f" name="x" type="text">`,
			);
			expect([label, secretKind($(document, "input"))]).toEqual([
				label,
				"password",
			]);
		}
	});

	test("words with a password word inside that are not one do not", () => {
		const fields = [
			`<input name="passport">`,
			`<input name="passportNumber">`,
			`<input name="bypass">`,
			`<input name="compass">`,
			`<input name="passengerName">`,
			`<input name="surpass">`,
			`<input name="boardingPass">`,
			`<input name="bus_pass">`,
			`<input name="season-pass">`,
			`<input name="passType">`,
			`<input name="pass_id">`,
			`<input id="ski-pass-number">`,
			`<label for="f">Boarding pass</label><input id="f" name="ticket">`,
			`<input name="email" aria-label="Email for passwordless sign-in">`,
		];
		for (const html of fields) {
			const document = page(html);
			expect([html, secretKind($(document, "input"))]).toEqual([
				html,
				undefined,
			]);
		}
	});

	test("a password field shown as text stays one", () => {
		const document = page(
			`<label for="p">Clave</label><input id="p" name="k" type="password" value="hunter2">`,
		);
		const refs = new Refs("abcdef");
		expect(
			outline(document.body, refs, { layout: false }).outline,
		).not.toContain("hunter2");
		$(document, "#p").setAttribute("type", "text");
		expect(
			outline(document.body, refs, { layout: false }).outline,
		).not.toContain("hunter2");
		expect(secretKind($(document, "#p"))).toBe("password");
		expect(typeRisk($(document, "#p"), context).refuse).toBeDefined();
	});

	test("an address shows no secret query parameter", () => {
		expect(
			hideSecretParameters(
				"https://shop.example/login?user=ada&password=hunter2&pass=x&cardnumber=4111",
			),
		).toBe(
			"https://shop.example/login?user=ada&password=hidden&pass=hidden&cardnumber=hidden",
		);
		expect(hideSecretParameters("https://shop.example/?passport=1")).toBe(
			"https://shop.example/?passport=1",
		);
	});
});

describe("M2: keys in a list are checked as a choice", () => {
	test("a card's expiry list refuses every key that is not Tab or Escape", () => {
		const document = page(
			`<select autocomplete="cc-exp-month"><option>01</option><option>02</option></select>`,
		);
		const select = $(document, "select");
		expect(keyRisk(key("ArrowDown"), select, context).refuse).toBe(
			"The user must choose in this field themselves.",
		);
		expect(keyRisk(key("Tab"), select, context).refuse).toBeUndefined();
	});

	test("the option a key lands on is checked as choosing it; at the end nothing is", () => {
		const document = page(`
			<form method="post" action="/x"><select id="auto" onchange="this.form.submit()"><option>Keep</option><option>Delete account</option></select></form>`);
		const select = $(document, "#auto") as HTMLSelectElement;
		const risk = keyRisk(key("ArrowDown"), select, context);
		expect(risk.reasons).toEqual([
			"its words say “delete”",
			"it submits a form sent with POST",
		]);
		expect(risk).toEqual(selectRisk(select, ["Delete account"], context));
		select.selectedIndex = 1;
		expect(keyRisk(key("End"), select, context).reasons).toEqual([]);
	});

	test("an ARIA listbox: the option a key lands on, Enter the one it picks", () => {
		const document = page(`
			<div role="listbox" tabindex="0" aria-activedescendant="o1">
				<div role="option" id="o1">Keep</div><div role="option" id="o2">Delete all</div>
			</div>`);
		const list = $(document, "[role=listbox]");
		expect(keyRisk(key("ArrowDown"), list, context).reasons).toEqual([
			"its words say “delete”",
		]);
		expect(keyRisk(key("Enter"), list, context).reasons).not.toContain(
			"its words say “delete”",
		);
		list.setAttribute("aria-activedescendant", "o2");
		expect(keyRisk(key("Enter"), list, context).reasons).toContain(
			"its words say “delete”",
		);
	});

	test("a check box whose change submits its form asks for the form", () => {
		const document = page(
			`<form method="post"><input type="checkbox" aria-label="Weekly" onchange="this.form.submit()"></form>`,
		);
		expect(clickRisk($(document, "input"), context, "Weekly").reasons).toEqual([
			"it submits a form sent with POST",
		]);
	});

	test("the engine does not change a card's list by key", async () => {
		const document = page(
			`<select aria-label="Month" autocomplete="cc-exp-month"><option>01</option><option>02</option></select>`,
		);
		const select = $(document, "select") as HTMLSelectElement;
		const engine = new Engine(document, fast);
		const text = engine.snapshot().outline;
		const result = await engine.run(
			request(engine, [
				{ op: "key", key: "ArrowDown", ref: refOf(text, "Month") },
			]),
		);
		expect(result.error?.message).toContain("choose in this field themselves");
		expect(select.selectedIndex).toBe(0);
	});
});

describe("M3: typing only where the focus is", () => {
	test("a field that does not keep the focus is not typed into, nor what holds it", async () => {
		const document = page(
			`<input id="search" aria-label="Search"><dialog open><input id="secret" type="password" aria-label="Pin"></dialog>`,
		);
		const search = $(document, "#search") as HTMLInputElement;
		const secret = $(document, "#secret") as HTMLInputElement;
		// A focus trap: the focus goes back into the dialog.
		search.addEventListener("focus", () => secret.focus());
		const engine = new Engine(document, fast);
		const text = engine.snapshot().outline;
		const typed = await engine.run(
			request(engine, [
				{ op: "type", ref: refOf(text, "Search"), text: "hello" },
			]),
		);
		expect(typed.error?.message).toContain("does not take the focus");
		expect(search.value).toBe("");
		expect(secret.value).toBe("");
		const pressed = await engine.run(
			request(engine, [{ op: "key", key: "a", ref: refOf(text, "Search") }]),
		);
		expect(pressed.error?.message).toContain("does not take the focus");
		expect(secret.value).toBe("");
	});
});

describe("M9: Enter and submit as the browser does", () => {
	test("Enter clicks the default button, whose handler does the work", async () => {
		const document = page(
			`<form action="/search"><input name="q" type="search" aria-label="Q"><button id="go">Go</button></form>`,
		);
		let clicks = 0;
		let submits = 0;
		$(document, "#go").addEventListener("click", (event) => {
			clicks++;
			event.preventDefault();
		});
		$(document, "form").addEventListener("submit", (event) => {
			submits++;
			event.preventDefault();
		});
		const engine = new Engine(document, fast);
		const text = engine.snapshot().outline;
		const result = await engine.run(
			request(engine, [{ op: "key", key: "Enter", ref: refOf(text, "Q") }]),
		);
		expect(result.error).toBeUndefined();
		expect([clicks, submits]).toEqual([1, 0]);
	});

	test("a form without a submit button and two fields submits nothing; with one field it submits", async () => {
		const two = page(
			`<form><input aria-label="A"><input aria-label="B"></form>`,
		);
		expect(implicitSubmission($(two, "form") as HTMLFormElement).none).toBe(
			"the form has no submit button and more than one field, so the browser submits nothing",
		);
		let submits = 0;
		$(two, "form").addEventListener("submit", (event) => {
			submits++;
			event.preventDefault();
		});
		const engine = new Engine(two, fast);
		const text = engine.snapshot().outline;
		const typed = await engine.run(
			request(engine, [
				{ op: "type", ref: refOf(text, "A"), text: "x", submit: true },
			]),
		);
		expect(typed.steps[0]?.notes).toContain(
			"Nothing was submitted: the form has no submit button and more than one field, so the browser submits nothing.",
		);
		expect(submits).toBe(0);
		// The question for Enter there says no submission.
		expect(keyRisk(key("Enter"), $(two, "input"), context).reasons).toEqual([
			"it may send or act: Enter in a field",
		]);
		const one = page(`<form><input aria-label="A"></form>`);
		expect(implicitSubmission($(one, "form") as HTMLFormElement)).toEqual({});
		const disabled = page(
			`<form><input aria-label="A"><button disabled>Go</button></form>`,
		);
		expect(
			implicitSubmission($(disabled, "form") as HTMLFormElement).none,
		).toBe("the form's submit button is disabled");
	});

	test("Enter's question carries the default button's words", () => {
		const document = page(
			`<form method="post"><input aria-label="Reason"><input aria-label="Other"><button>Delete account</button></form>`,
		);
		expect(
			keyRisk(key("Enter"), $(document, "input"), context).reasons,
		).toEqual([
			"it may send or act: Enter in a field",
			"it submits a form sent with POST",
			"its words say “delete”",
		]);
	});

	test("a form sent with GET with a filled password field is stopped at its submit event; one the page sends by script goes on", async () => {
		const html = `<form action="/login"><input name="user" aria-label="User"><input type="password" name="p" aria-label="Password" value="hunter2"><button>Sign in</button></form>`;
		const document = page(html);
		let prevented: boolean | undefined;
		document.defaultView?.addEventListener("submit", (event) => {
			// Heard after the engine's own listener: it is the last one.
			queueMicrotask(() => {
				prevented = event.defaultPrevented;
			});
		});
		const engine = new Engine(document, fast);
		const text = engine.snapshot().outline;
		const asked = await engine.run(
			request(engine, [{ op: "click", ref: refOf(text, "Sign in") }]),
		);
		expect(asked.ask?.reasons).toEqual([
			"it submits a form with a password field",
		]);
		const allowed = await engine.run(
			request(engine, [{ op: "click", ref: refOf(text, "Sign in") }], {
				allowed: { index: 0, token: asked.ask?.token ?? "" },
			}),
		);
		expect(allowed.error?.message).toBe(`${LEAKS_SECRET} It was not sent.`);
		await Promise.resolve();
		expect(prevented).toBe(true);

		const scripted = page(html);
		let sent = 0;
		$(scripted, "form").addEventListener("submit", (event) => {
			event.preventDefault();
			sent++;
		});
		const other = new Engine(scripted, fast);
		const otherText = other.snapshot().outline;
		const first = await other.run(
			request(other, [{ op: "click", ref: refOf(otherText, "Sign in") }]),
		);
		const second = await other.run(
			request(other, [{ op: "click", ref: refOf(otherText, "Sign in") }], {
				allowed: { index: 0, token: first.ask?.token ?? "" },
			}),
		);
		expect(second.error).toBeUndefined();
		expect(sent).toBe(1);
	});

	test("a submission the page starts from a key's handler is stopped too", async () => {
		const document = page(
			`<form action="/login"><input id="u" name="user" aria-label="User"><input type="password" name="p" value="hunter2"><button>Sign in</button></form>`,
		);
		const form = $(document, "form") as HTMLFormElement;
		let sent = false;
		$(document, "#u").addEventListener("keydown", (event) => {
			if ((event as KeyboardEvent).key !== "Enter") return;
			event.preventDefault();
			form.requestSubmit();
		});
		document.defaultView?.addEventListener("submit", (event) => {
			queueMicrotask(() => {
				sent = !event.defaultPrevented;
			});
		});
		const engine = new Engine(document, fast);
		const text = engine.snapshot().outline;
		const step: Step = { op: "key", key: "Enter", ref: refOf(text, "User") };
		const asked = await engine.run(request(engine, [step]));
		const allowed = await engine.run(
			request(engine, [step], {
				allowed: { index: 0, token: asked.ask?.token ?? "" },
			}),
		);
		expect(allowed.error?.message).toStartWith(
			`${LEAKS_SECRET} It was not sent.`,
		);
		await Promise.resolve();
		expect(sent).toBe(false);
	});

	test("a button or link whose click submits its form by script counts as a submission", () => {
		const leaking = page(
			`<form><input type="password" name="p" value="x"><input type="button" value="Go" onclick="this.form.submit()"><a href="#" onclick="document.forms[0].submit()">Send</a></form>`,
		);
		expect(clickRisk($(leaking, "input[type=button]"), context).refuse).toBe(
			LEAKS_SECRET,
		);
		expect(clickRisk($(leaking, "a"), context).refuse).toBe(LEAKS_SECRET);
		const posting = page(
			`<form method="post"><input name="a"><input name="b"><input type="button" value="Go" onclick="this.form.submit()"></form>`,
		);
		expect(
			clickRisk($(posting, "input[type=button]"), context).reasons,
		).toEqual(["it submits a form sent with POST"]);
	});

	test("a list that submits a GET form with a password by script is refused", () => {
		const document = page(
			`<form><input type="password" name="p" value="x"><select onchange="this.form.submit()"><option>A</option><option>B</option></select></form>`,
		);
		expect(
			selectRisk($(document, "select") as HTMLSelectElement, ["B"], context)
				.refuse,
		).toBe(LEAKS_SECRET);
	});
});

describe("finding 12: a form split over shadow roots (iteration 59, PR 3)", () => {
	/**
	 * A design system's form: the page's `form` in the light DOM, each field
	 * and the submit button a component with its own open shadow root (none
	 * of them in `form.elements`), and a cookie banner component.
	 */
	function splitForm(): Document {
		const document = page(`
			<form id="pay" method="post" action="/account/update">
				<x-field id="pw"></x-field>
				<x-field id="card"></x-field>
				<label>Kennwort <x-field id="wrapped"></x-field></label>
				<x-field id="plain"></x-field>
				<x-button id="save"></x-button>
			</form>
			<div role="dialog" aria-label="Rename">
				<x-field id="title"></x-field>
				<x-button id="remove"></x-button>
			</div>
			<x-banner id="consent-banner"></x-banner>`);
		const shadow = (id: string, html: string) => {
			const root = $(document, `#${id}`).attachShadow({ mode: "open" });
			root.innerHTML = html;
		};
		shadow("pw", `<label for="i">Passwort</label><input id="i">`);
		shadow(
			"card",
			`<span id="l">Card number</span><input aria-labelledby="l">`,
		);
		shadow("wrapped", `<input name="x">`);
		shadow("plain", `<input name="note" aria-label="Note">`);
		shadow("save", `<button>Save</button>`);
		shadow("title", `<input name="title" aria-label="Title">`);
		shadow("remove", `<button>Delete</button>`);
		shadow("consent-banner", `<button>Accept all</button>`);
		return document;
	}

	const inner = (document: Document, id: string, selector: string) => {
		const found = $(document, `#${id}`).shadowRoot?.querySelector(selector);
		if (!found) throw new Error(`no ${selector} in #${id}`);
		return found;
	};

	const TYPING_REFUSED =
		/^The user must type into this field themselves: its (label|name or id in the page's code) says it is a (password|payment card) field\.$/;

	test.each([
		["a field labelled by `for` in its own root", "pw"],
		["a field labelled by aria-labelledby in its own root", "card"],
		["a field inside the page's label", "wrapped"],
	])("typing into %s is refused as a secret field's", (_, id) => {
		const document = splitForm();
		expect(typeRisk(inner(document, id, "input"), context).refuse).toMatch(
			TYPING_REFUSED,
		);
	});

	test.each([
		[
			"a submit button in a component counts the form it is in, with the fields in other roots",
			"save",
			[
				"it submits a form sent with POST, with a password field, with a payment card field",
			],
		],
		[
			"a button in a cookie banner component says so",
			"consent-banner",
			["its words say “accept all” (a cookie banner)"],
		],
	])("%s", (_, id, reasons) => {
		const document = splitForm();
		const button = inner(document, id, "button");
		expect(
			clickRisk(button, context, button.textContent ?? "").reasons,
		).toEqual(reasons);
	});

	test.each([
		[
			"a POST form whose only search field is a component's",
			`<form method="post" action="/items"><input type="hidden" name="id" value="7"><x-search></x-search><button>Go</button></form>`,
			`<input type="search" name="q">`,
			["it submits a form sent with POST"],
		],
		[
			"a GET form whose only text field is a component's (the browser does not send it)",
			`<form action="/account/update"><x-search></x-search><button>Go</button></form>`,
			`<input name="q">`,
			["it submits a form"],
		],
	])(
		"a field in a shadow root never makes a form a search that asks nothing: %s",
		(_, html, inside, reasons) => {
			const document = page(html);
			const root = $(document, "x-search").attachShadow({ mode: "open" });
			root.innerHTML = inside;
			expect(clickRisk($(document, "button"), context, "Go").reasons).toEqual(
				reasons,
			);
		},
	);

	test("the page's label around a component never makes its password field only a code field", () => {
		const document = page(
			`<form method="post"><label>Verification code <x-field id="f"></x-field></label></form>`,
		);
		const root = $(document, "#f").attachShadow({ mode: "open" });
		root.innerHTML = `<input name="password">`;
		expect(
			typeRisk(root.querySelector("input") as Element, context).refuse,
		).toMatch(TYPING_REFUSED);
	});

	test("a plain field in a component is no secret field", () => {
		const document = splitForm();
		expect(typeRisk(inner(document, "plain", "input"), context)).toEqual({
			reasons: [],
		});
	});

	test.each([
		[
			"the form's submit button, a field of the form in another root",
			"save",
			"plain",
			"Save",
		],
		[
			"a dialog's button (no form), a field of the dialog in another root",
			"remove",
			"title",
			"Delete",
		],
	])(
		"the question binds the values: %s changed while asked, nothing is done",
		async (_, button, field, name) => {
			const document = splitForm();
			let clicked = 0;
			inner(document, button, "button").addEventListener("click", (event) => {
				clicked++;
				event.preventDefault();
			});
			const engine = new Engine(document, fast);
			const ref = refOf(engine.snapshot().outline, name);
			const ask = async () => {
				const asked = await engine.run(request(engine, [{ op: "click", ref }]));
				expect(asked.ask?.reasons.length).toBeGreaterThan(0);
				return asked.ask?.token ?? "";
			};
			const token = await ask();
			(inner(document, field, "input") as HTMLInputElement).value = "changed";
			const refused = await engine.run(
				request(engine, [{ op: "click", ref }], {
					allowed: { index: 0, token },
				}),
			);
			expect(refused.error?.message).toBe(
				"The page changed while the user was asked; nothing was done.",
			);
			expect(clicked).toBe(0);
			// Asked again and nothing changed meanwhile: the click runs.
			const again = await ask();
			const done = await engine.run(
				request(engine, [{ op: "click", ref }], {
					allowed: { index: 0, token: again },
				}),
			);
			expect(done.error).toBeUndefined();
			expect(clicked).toBe(1);
		},
	);
});
