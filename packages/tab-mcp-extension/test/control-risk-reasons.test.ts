/**
 * The risk check's fixtures with their reasons (`control/risk.ts`), one
 * kind of step after the other; the review's findings are in
 * control-risk.test.ts.
 */

import { describe, expect, test } from "bun:test";
import { checkoutPage } from "../src/control/address.ts";
import { outline, Refs } from "../src/control/outline.ts";
import {
	clickRisk,
	dragRisk,
	keyRisk,
	parseKey,
	scrollRisk,
	selectRisk,
	typeRisk,
} from "../src/control/risk.ts";
import { $, PAGE, putInFrame, testPages } from "./control-dom.ts";

const { page } = testPages();

describe("the risk check (fixtures with their reasons)", () => {
	const reasons = (html: string, selector: string, url = PAGE) => {
		const document = page(html, url);
		return clickRisk($(document, selector), { href: url }).reasons;
	};

	test("an answer (Yes, OK) is weighed by its dialog's question: a deletion, a payment, something sent", () => {
		const answer = (
			question: string,
			name: string,
			role = "alertdialog",
			other = "<button>No</button>",
		) =>
			reasons(
				`<div role="${role}" aria-label="Please confirm"><p>${question}</p><button id="yes">${name}</button>${other}</div>`,
				"#yes",
			);
		expect(answer("Delete this task permanently?", "Yes")).toEqual([
			"it answers a question that says “delete”",
		]);
		expect(answer("This task will be deleted.", "OK", "dialog")).toEqual([
			"it answers a question that says “deleted”",
		]);
		expect(answer("Eintrag wird gelöscht.", "Ja, weiter")).toEqual([
			"it answers a question that says “gelöscht”",
		]);
		// The sentence that asks says what happens; the rest may only name the thing, and is told apart.
		expect(answer("Delete this?</p><p>Buy milk", "Yes")).toEqual([
			"it answers a question that says “delete”, in a dialog that also says “buy”",
		]);
		expect(
			answer(
				"This will permanently delete your account.</p><p>Send us feedback too?",
				"Yes",
			),
		).toEqual([
			"it answers a question that says “send”, in a dialog that also says “delete”",
		]);
		// Another word of the same kind too: an Allow for the first does not cover it.
		expect(
			answer(
				"Remove this device?</p><p>This will also cancel subscription and close account.",
				"Yes",
			),
		).toEqual([
			"it answers a question that says “remove”, in a dialog that also says “cancel subscription”",
		]);
		expect(answer("Are you sure?</p><p>You will pay 50.–", "Yes")).toEqual([
			"it answers a question that says “pay”",
		]);
		expect(answer("Delete the draft and send the rest?", "Yes")).toEqual([
			"it answers a question that says “delete” and “send”",
		]);
		// Ant Design asks in a tooltip.
		expect(answer("Remove the row?", "OK", "tooltip")).toEqual([
			"it answers a question that says “remove”",
		]);
		expect(answer("Send it to everybody?", "Continue")).toEqual([
			"it answers a question that says “send”",
		]);
		// Links and inputs to choose from; the question in a live region.
		for (const [yes, no] of [
			[`<button id="yes">Yes</button>`, `<a href="#">Cancel</a>`],
			[`<a id="yes" href="#">Yes</a>`, `<a href="#">No</a>`],
			[
				`<input id="yes" type="button" value="Yes">`,
				`<input type="button" value="No">`,
			],
		])
			expect(
				reasons(
					`<div role="dialog"><div role="alert">This will permanently delete the project.</div>${yes}${no}</div>`,
					"#yes",
				),
			).toEqual(["it answers a question that says “delete”"]);
		// Any other question, a message with nothing to choose, a button that says what it does.
		expect(answer("Save your changes?", "Yes")).toEqual([]);
		expect(answer("The task was deleted.", "OK", "dialog", "")).toEqual([]);
		expect(
			answer(
				`Save the note?<div contenteditable="true">delete the old one</div>`,
				"OK",
			),
		).toEqual([]);
		expect(answer("Delete this task?", "No, keep it")).toEqual([]);
		expect(answer("Delete this task?", "Cancel")).toEqual([]);
		// Not in a dialog; a dialog that is a whole form or article.
		expect(answer("Delete this task?", "Yes", "region")).toEqual([]);
		expect(answer(`Delete ${"or not ".repeat(100)}`, "Yes")).toEqual([]);
	});

	test("a character without a width parts words", () => {
		for (const space of ["\u200b", "\u2060", "\ufeff"])
			expect(
				reasons(`<button>Delete${space}account</button>`, "button"),
			).toEqual(["its words say “delete”"]);
	});

	test("the bin of every icon set is a delete", () => {
		for (const icon of [
			`<i class="bi bi-trash3"></i>`,
			`<i class="bi bi-trash3-fill"></i>`,
			`<svg class="tabler-icon tabler-icon-trash"></svg>`,
			`<span class="anticon anticon-delete"></span>`,
			`<svg class="lucide lucide-trash-2"></svg>`,
		])
			expect(reasons(`<button>${icon}</button>`, "button")).toEqual([
				"its words say “delete”",
			]);
	});

	test("new-password on a field with suggestions or of several lines only turns autofill off; its words still count", () => {
		const refused = (html: string) =>
			typeRisk($(page(html), "input, textarea"), { href: PAGE }).refuse !==
			undefined;
		expect(
			refused(
				`<input role="combobox" autocomplete="new-password" aria-label="City">`,
			),
		).toBe(false);
		expect(
			refused(
				`<input aria-autocomplete="list" autocomplete="new-password" aria-label="City">`,
			),
		).toBe(false);
		expect(
			refused(
				`<textarea autocomplete="new-password" aria-label="Notes"></textarea>`,
			),
		).toBe(false);
		expect(
			refused(`<input autocomplete="new-password" aria-label="City">`),
		).toBe(true);
		expect(
			refused(
				`<input role="combobox" autocomplete="current-password" aria-label="City">`,
			),
		).toBe(true);
		expect(
			refused(
				`<input role="combobox" autocomplete="new-password" aria-label="Password">`,
			),
		).toBe(true);
		expect(
			refused(
				`<input type="password" role="combobox" autocomplete="new-password" aria-label="City">`,
			),
		).toBe(true);
	});

	test("in a field of several lines a help text that gets to a password does not make it one; its name, its placeholder and any word about cards do", () => {
		const refused = (html: string) =>
			typeRisk($(page(html), "input, textarea"), { href: PAGE }).refuse !==
			undefined;
		const help =
			"Provide any instructions required to access the extension beyond entering the provided username and password";
		for (const html of [
			`<label>Additional instructions <textarea></textarea> 0/500 ${help}</label>`,
			`<span id="l">Additional instructions</span><p id="h">${help}</p><textarea aria-labelledby="l h"></textarea>`,
			`<label for="t">Additional instructions ${help}</label><textarea id="t"></textarea>`,
			`<textarea aria-label="Additional instructions" title="${help}"></textarea>`,
		])
			expect(refused(html)).toBe(false);
		for (const html of [
			`<label>Password <textarea></textarea> ${help}</label>`,
			`<label>Um das Konto zu verbinden, geben Sie hier bitte Ihr Passwort ein <textarea></textarea></label>`,
			`<label>Pour associer votre compte à notre service, saisissez ici votre mot de passe <textarea></textarea></label>`,
			// What a field holds is no part of the label.
			`<label for="b"><select><option>one two three four five six seven<option>eight nine ten eleven twelve thirteen</select> Password</label><textarea id="b"></textarea>`,
			`<label><textarea>one two three four five six seven eight nine ten eleven twelve thirteen</textarea><span>Passphrase</span></label>`,
			`<textarea name="password" aria-label="${help}"></textarea>`,
			`<textarea aria-label="Accounts" placeholder="One account in each line, first the name, then a colon and then its password"></textarea>`,
			`<label>Please enter all the payment details for this booking of yours here: name, address, credit card number <textarea></textarea></label>`,
			// One line: every word counts.
			`<label>Additional instructions <input> ${help}</label>`,
		])
			expect(refused(html)).toBe(true);
	});

	test("forms: a search asks nothing; any other submission asks, with what weighs", () => {
		expect(
			reasons(
				`<form role="search"><input name="q"><button>Go</button></form>`,
				"button",
			),
		).toEqual([]);
		expect(
			reasons(
				`<form method="get" action="/search"><input name="q"><button>Go</button></form>`,
				"button",
			),
		).toEqual([]);
		expect(
			reasons(
				`<form><input name="title"><button>Save</button></form>`,
				"button",
			),
		).toEqual(["it submits a form"]);
		expect(
			reasons(
				`<form method="post"><input name="u"><input type="password" name="p"><button>Log in</button></form>`,
				"button",
			),
		).toEqual(["it submits a form sent with POST, with a password field"]);
		expect(
			reasons(
				`<form><input autocomplete="cc-number"><button>Next</button></form>`,
				"button",
			),
		).toEqual(["it submits a form with a payment card field"]);
		expect(
			reasons(
				`<form action="https://other.example/x"><input name="a"><input name="b"><button>Next</button></form>`,
				"button",
			),
		).toEqual(["it submits a form to another site (https://other.example)"]);
		// The button's own method and address override its form's.
		expect(
			reasons(
				`<form method="get" action="/search"><input name="q"><button formmethod="post" formaction="https://other.example/">Go</button></form>`,
				"button",
			),
		).toEqual([
			"it submits a form sent with POST, to another site (https://other.example)",
		]);
		// A search form to another site is no search exemption (rule 2).
		expect(
			reasons(
				`<form role="search" action="https://other.example/c"><input name="q"><button>Go</button></form>`,
				"button",
			),
		).toEqual(["it submits a form to another site (https://other.example)"]);
		// A filter field does not make a bigger form a search.
		expect(
			reasons(
				`<form><input type="search" name="f"><input name="title"><button>Save</button></form>`,
				"button",
			),
		).toEqual(["it submits a form"]);
	});

	test("what a click activates: a label's control, a button around a span", () => {
		expect(
			reasons(
				`<form><input name="a"><input id="s" type="submit" value="Send it"><label for="s" id="l">Go</label></form>`,
				"#l",
			),
		).toEqual(["it submits a form", "its words say “send”"]);
		expect(
			reasons(`<button><span id="s">Place order</span></button>`, "#s"),
		).toEqual(["its words say “place order”"]);
	});

	test("links: another site asks; a short name's words ask, a headline's do not; an address by its acting words", () => {
		expect(
			reasons(`<a href="https://other.example/">Partner</a>`, "a"),
		).toEqual(["it goes to another site: https://other.example"]);
		// Whatever its role: a sanitizer keeps role="button".
		expect(
			reasons(
				`<a role="button" href="https://other.example/?q=1">Next</a>`,
				"a",
			),
		).toEqual(["it goes to another site: https://other.example"]);
		expect(reasons(`<a role="button" href="/setup.exe">Next</a>`, "a")).toEqual(
			["it downloads a file"],
		);
		expect(reasons(`<a href="/x">Delete</a>`, "a")).toEqual([
			"its words say “delete”",
		]);
		expect(
			reasons(`<a href="/news/1">Wir kaufen einen Bauernhof</a>`, "a"),
		).toEqual([]);
		expect(
			reasons(
				`<a href="/account/delete">Manage everything about your account here</a>`,
				"a",
			),
		).toEqual(["its words say “delete”"]);
	});

	test("anchors that run script and role-less clickables are matched whatever their name", () => {
		expect(
			reasons(`<a href="#">Delete this conversation now</a>`, "a"),
		).toEqual(["its words say “delete”"]);
		expect(
			reasons(`<div onclick="x()">Delete this conversation now</div>`, "div"),
		).toEqual(["its words say “delete”"]);
		// Hidden words count too, though the outline leaves them out (L3).
		expect(
			reasons(
				`<div onclick="x()">Open <span hidden>and delete</span></div>`,
				"div",
			),
		).toEqual(["its words say “delete”"]);
	});

	test("words in four languages; a cookie banner is named", () => {
		expect(reasons(`<button>Bestellen</button>`, "button")).toEqual([
			"its words say “bestellen”",
		]);
		expect(reasons(`<button>Supprimer le compte</button>`, "button")).toEqual([
			"its words say “supprimer”",
		]);
		expect(reasons(`<button>Elimina</button>`, "button")).toEqual([
			"its words say “elimina”",
		]);
		expect(
			reasons(
				`<div id="cookie-banner"><button>Alle akzeptieren</button></div>`,
				"button",
			),
		).toEqual(["its words say “alle akzeptieren” (a cookie banner)"]);
	});

	test("no question for bare Cancel, Sign in, an icon-only button (the documented miss)", () => {
		expect(reasons(`<button>Cancel</button>`, "button")).toEqual([]);
		expect(reasons(`<button>Sign in</button>`, "button")).toEqual([]);
		expect(reasons(`<button><svg></svg></button>`, "button")).toEqual([]);
	});

	test("a checkout page asks for every button, not for a plain link of the site or within the page", () => {
		expect(checkoutPage("https://shop.example/checkout/step-2")).toBe(true);
		expect(checkoutPage("https://shop.example/de/warenkorb")).toBe(true);
		expect(checkoutPage("https://shop.example/orders/12")).toBe(true);
		expect(checkoutPage("https://shop.example/payments-faq-page")).toBe(true);
		expect(checkoutPage("https://shop.example/products/1")).toBe(false);
		const cart = "https://shop.example/cart";
		expect(reasons(`<button>Apply</button>`, "button", cart)).toEqual([
			"the page is a checkout or an account's settings",
		]);
		expect(reasons(`<a href="/help">Help</a>`, "a", cart)).toEqual([]);
		expect(reasons(`<a href="#main">Skip to content</a>`, "a", cart)).toEqual(
			[],
		);
	});

	test("a single-page app's checkout: the route in the address's fragment counts as a path does; an anchor does not", () => {
		for (const [hash, is] of [
			["#/checkout", true],
			["#!/cart/payment", true],
			["#!cart", true],
			["#/de/Warenkorb?step=2", true],
			["#/account/delete", true],
			["#/orders/12#top", true],
			["#/products/1", false],
			["#/", false],
			// The route's path only, as for an address.
			["#/search?q=payment", false],
			["#/articles/1#payment", false],
			// Anchors, texts to scroll to, a page's own state.
			["#payment-methods", false],
			["#checkout", false],
			["#tag/Orders", false],
			["#:~:text=pay/order", false],
			["#tab=billing", false],
			["#", false],
		] as const)
			expect([hash, checkoutPage(`https://shop.example/app${hash}`)]).toEqual([
				hash,
				is,
			]);
		const why = "the page is a checkout or an account's settings";
		const route = "https://shop.example/#/checkout";
		expect(reasons(`<button>Apply</button>`, "button", route)).toEqual([why]);
		expect(reasons(`<a href="#/help">Help</a>`, "a", route)).toEqual([]);
		expect(
			reasons(
				`<button>Apply</button>`,
				"button",
				"https://news.example/how-to#payment-methods",
			),
		).toEqual([]);
	});

	test("a same-origin frame is weighed by its own address too, and by every page around it", () => {
		const why = "the page is a checkout or an account's settings";
		const weigh = (top: string, middle: string, inner: string) => {
			const outer = page(`<iframe id="f"></iframe>`, top);
			const between = page(`<iframe id="f"></iframe>`, middle);
			const frame = page(`<button>Apply</button><i id="to">Slot</i>`, inner);
			putInFrame(outer, "#f", between);
			putInFrame(between, "#f", frame);
			const context = { href: top };
			return [
				clickRisk($(frame, "button"), context).reasons,
				dragRisk($(frame, "#to"), $(frame, "#to"), context).reasons,
				// The page around it stays what it is.
				clickRisk($(outer, "#f"), context).reasons,
			];
		};
		const shop = "https://shop.example";
		for (const frame of [`${shop}/checkout`, `${shop}/app#/checkout`])
			expect(weigh(PAGE, `${shop}/app`, frame)).toEqual([[why], [why], []]);
		// `srcdoc` has no address of its own: the frame around it counts.
		expect(weigh(PAGE, `${shop}/checkout`, "about:srcdoc")).toEqual([
			[why],
			[why],
			[],
		]);
		expect(weigh(PAGE, `${shop}/app`, "about:blank")).toEqual([[], [], []]);
	});

	test("a link in a same-origin frame is compared with the frame's own address: `#` in a checkout asks, and says all its words, as in the page itself (DEC-254)", () => {
		const why = "the page is a checkout or an account's settings";
		const shop = "https://shop.example";
		const top = `${shop}/app`;
		const inFrame = (html: string, url: string) => {
			const outer = page(`<iframe id="f"></iframe>`, top);
			const frame = page(html, url);
			putInFrame(outer, "#f", frame);
			return clickRisk($(frame, "a"), { href: top }).reasons;
		};
		const pay = `<a href="#" onclick="go()">Continue</a>`;
		expect(reasons(pay, "a", `${shop}/checkout`)).toEqual([why]);
		expect(inFrame(pay, `${shop}/checkout`)).toEqual([why]);
		const long = `<a href="#">Delete my whole account now</a>`;
		const said = reasons(long, "a", `${shop}/part`);
		expect(said).toEqual(["its words say “delete”"]);
		expect(inFrame(long, `${shop}/part`)).toEqual(said);
		// An anchor in the frame's page, and a plain link to the site, are no checkout action.
		expect(
			inFrame(`<a href="#main">Skip to content</a>`, `${shop}/checkout`),
		).toEqual([]);
		expect(inFrame(`<a href="/help">Help</a>`, `${shop}/checkout`)).toEqual([]);
		// To the page around it: from the frame that is another page.
		expect(
			inFrame(`<a href="/app#x">How to delete a file</a>`, `${shop}/part`),
		).toEqual([]);
	});

	test("a link to another route of the same page says its address's words, as a path does; an anchor does not (DEC-254)", () => {
		const said = ["its words say “delete”"];
		for (const href of [
			"/account/delete",
			"#/account/delete",
			"#!/account/delete",
			"/other#/account/delete",
		])
			expect([href, reasons(`<a href="${href}">Continue</a>`, "a")]).toEqual([
				href,
				said,
			]);
		for (const href of ["#delete", "#/docs/deleted-files", "#", "#/"])
			expect([href, reasons(`<a href="${href}">Continue</a>`, "a")]).toEqual([
				href,
				[],
			]);
	});

	test("downloads ask; choosing a file is refused", () => {
		expect(reasons(`<a href="/setup.exe">Get it</a>`, "a")).toEqual([
			"it downloads a file",
		]);
		expect(reasons(`<a href="/report" download>Report</a>`, "a")).toEqual([
			"it downloads a file",
		]);
		const document = page(`<input type="file">`);
		expect(clickRisk($(document, "input"), { href: PAGE }).refuse).toBe(
			"Choosing a file is for the user to do.",
		);
	});

	test("a refused field says what made it one, never the page's words", () => {
		const document = page(`
			<input id="a1" autocomplete="off new-password" aria-label="Additional instructions">
			<input id="a2" name="user_password_hint" aria-label="Hint">
			<input id="a3" aria-label="Your IBAN">
			<input id="a4" type="password" aria-label="Password">`);
		const said = ["a1", "a2", "a3", "a4"].map(
			(id) => typeRisk($(document, `#${id}`), { href: PAGE }).refuse,
		);
		expect(said).toEqual([
			"The user must type into this field themselves: its autocomplete attribute says it is a password field.",
			"The user must type into this field themselves: its name or id in the page's code says it is a password field.",
			"The user must type into this field themselves: its label says it is a payment card field.",
			"The user must type into this field themselves.",
		]);
		// Shown in the clear by a toggle: it was one before.
		$(document, "#a4").setAttribute("type", "text");
		$(document, "#a4").setAttribute("aria-label", "Secret");
		expect(typeRisk($(document, "#a4"), { href: PAGE }).refuse).toBe(
			"The user must type into this field themselves.",
		);
	});

	test("typing: password and card fields refused; a one-time code asks; with submit, the form's rule", () => {
		const document = page(`
			<input id="p" type="password"><input id="c" autocomplete="cc-csc">
			<input id="o" autocomplete="one-time-code">
			<input id="shown" type="text" name="password">
			<label>Passwort <input id="de"></label>
			<input id="otp" name="one-time-password">
			<form method="post"><input id="t" name="comment"></form>`);
		const risk = (id: string, submit = false) =>
			typeRisk($(document, `#${id}`), { href: PAGE }, submit);
		expect(risk("p").refuse).toBe(
			"The user must type into this field themselves.",
		);
		// A password shown as text, by its name or label, in English or German.
		for (const id of ["shown", "de"])
			expect(risk(id).refuse).toStartWith(
				"The user must type into this field themselves: ",
			);
		expect(risk("otp").reasons).toEqual([
			"it types into a one-time code field",
		]);
		expect(risk("c").refuse).toBe(
			"The user must type into this field themselves: its autocomplete attribute says it is a payment card field.",
		);
		expect(risk("o").reasons).toEqual(["it types into a one-time code field"]);
		expect(risk("t").reasons).toEqual([]);
		expect(risk("t", true).reasons).toEqual([
			"it submits a form sent with POST",
		]);
	});

	test("choosing: an option's words ask", () => {
		const document = page(
			`<select><option>Keep</option><option>Delete selected</option></select>`,
		);
		const select = $(document, "select") as HTMLSelectElement;
		expect(
			selectRisk(select, ["Delete selected"], { href: PAGE }).reasons,
		).toEqual(["its words say “delete”"]);
		expect(selectRisk(select, ["Keep"], { href: PAGE }).reasons).toEqual([]);
	});

	test("choosing: a card's expiry select refused, and outlined without its choice", () => {
		const document = page(`
			<label>Expiry month
				<select autocomplete="cc-exp-month"><option>01</option><option selected>07</option></select>
			</label>`);
		const select = $(document, "select") as HTMLSelectElement;
		expect(selectRisk(select, ["01"], { href: PAGE }).refuse).toBe(
			"The user must choose in this field themselves.",
		);
		const { outline: text } = outline(document.body, new Refs("k3f9x2"), {
			layout: false,
		});
		expect(text).toContain("(hidden)");
		expect(text).not.toContain("07");
		expect(text).not.toContain("option");
	});

	test("keys, before any event: Tab free, Enter in a comment box asks, in a search field not, e on the body asks, Backspace in a password field refused", () => {
		const document = page(`
			<textarea id="comment"></textarea>
			<form role="search"><input id="q"></form>
			<input id="pw" type="password">
			<button id="b">Place order</button>
			<button id="next" type="button">Next</button>
			<input id="box" type="checkbox">
			<form role="search" action="https://other.example/c"><input id="away"></form>`);
		const risk = (text: string, selector?: string) => {
			const key = parseKey(text);
			if (!key) throw new Error(`not a key: ${text}`);
			return keyRisk(key, selector ? $(document, selector) : document.body, {
				href: PAGE,
			});
		};
		expect(risk("Tab", "#comment").reasons).toEqual([]);
		expect(risk("Shift+Tab", "#pw").reasons).toEqual([]);
		expect(risk("Enter", "#comment").reasons).toEqual([
			"it may send or act: Enter in a field",
		]);
		expect(risk("Control+Enter", "#comment").reasons).toEqual([
			"it may send or act: Enter in a field",
		]);
		expect(risk("Enter", "#q").reasons).toEqual([]);
		expect(risk("e").reasons).toEqual(["it may be a keyboard shortcut"]);
		expect(risk("a", "#comment").reasons).toEqual([]);
		expect(risk("Backspace", "#pw").refuse).toBe(
			"The user must type into this field themselves.",
		);
		expect(risk("Enter", "#b").reasons).toEqual([
			"it may send or act: Enter on a button or link",
			"its words say “place order”",
		]);
		// A button or link always asks for Enter and Space (the page's keydown acts first).
		expect(risk("Enter", "#next").reasons).toEqual([
			"it may send or act: Enter on a button or link",
		]);
		expect(risk("Space", "#next").reasons).toEqual([
			"it may send or act: Space on a button or link",
		]);
		expect(risk("Space", "#box").reasons).toEqual([]);
		// A search to another site asks like any submission there.
		expect(risk("Enter", "#away").reasons).toEqual([
			"it submits a form to another site (https://other.example)",
		]);
		expect(parseKey("Control++")).toEqual({
			key: "+",
			shift: false,
			control: true,
			alt: false,
			meta: false,
		});
		expect(parseKey("Hyper+a")).toBeUndefined();
	});

	test("the risk check finds nothing in a plain click or a scroll, whatever the site's setting (level 3 asks in consent.ts)", () => {
		const document = page(`<button>Next</button>`);
		expect(clickRisk($(document, "button"), { href: PAGE }).reasons).toEqual(
			[],
		);
		expect(scrollRisk().reasons).toEqual([]);
	});
});
