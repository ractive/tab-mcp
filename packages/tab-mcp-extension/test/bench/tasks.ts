/**
 * The calls an ideal AI app needs for a task (finding 9 of iteration 59):
 * a browser task's time is its number of model turns, so the browser test
 * (extension.browser.test.ts) fails when one of these needs more calls than
 * recorded here, and when it needs fewer, so that the record follows.
 *
 * A `Player` plays the task as an ideal AI app would and no better: it
 * knows the page only from the answers it got. Where an answer lacks what
 * the next step needs (a reference, a text to look for) it calls
 * browser_snapshot, as an AI app must; steps a call did not run go into
 * another call. So an answer that says less than before costs a call here.
 */

import type { BenchResult } from "./bench.ts";

export interface PlayerHost {
	call(name: string, args?: Record<string, unknown>): Promise<BenchResult>;
	/** The user's Allow, once the panel shows the question. */
	allow(): Promise<void>;
	/** Evaluate in the page: the user's own doing, or what the task left there. */
	page<T = unknown>(expression: string): Promise<T>;
}

type StepArgs = Record<string, unknown>;

export class Player {
	readonly #host: PlayerHost;
	/** What the last answer said. */
	#seen = "";
	/** The page key of the last answer that had one. */
	#key = "";
	calls = 0;

	get key(): string {
		return this.#key;
	}

	constructor(host: PlayerHost) {
		this.#host = host;
	}

	page<T = unknown>(expression: string): Promise<T> {
		return this.#host.page<T>(expression);
	}

	async call(name: string, args?: StepArgs, asked = false): Promise<string> {
		this.calls++;
		if (this.calls > 20)
			throw new Error(`too many calls; last:\n${this.#seen}`);
		const calling = this.#host.call(name, args);
		if (asked) await this.#host.allow();
		const result = await calling;
		this.#seen = result.content.map((c) => c.text ?? "").join("\n");
		if (result.isError) throw new Error(`${name}: ${this.#seen}`);
		this.#key = /^Page ([a-z0-9]{6}) · /m.exec(this.#seen)?.[1] ?? this.#key;
		return this.#seen;
	}

	/** The text `what` matches: from the last answer, else from a snapshot. */
	async see(what: RegExp): Promise<string> {
		const found =
			what.exec(this.#seen) ?? what.exec(await this.call("browser_snapshot"));
		if (!found) throw new Error(`no ${what} in\n${this.#seen}`);
		return found[1] ?? found[0];
	}

	/** The reference of the element named so. */
	ref(name: string): Promise<string> {
		return this.see(new RegExp(`"${name}"[^\n]*? \\[(e\\d+)\\]`));
	}

	/** The steps in one call; those it did not run, in the next one. `asked`: the user allows what it asks. */
	async act(steps: StepArgs[], asked = false): Promise<void> {
		let pending = steps;
		while (pending.length > 0) {
			const answer = await this.call(
				"browser_act",
				{ ...(this.#key ? { page: this.#key } : {}), steps: pending },
				asked,
			);
			const ran = Number(/Done: (\d+) of \d+ steps?\./.exec(answer)?.[1] ?? 0);
			pending = pending.slice(ran);
		}
	}
}

export interface IdealTask {
	task: string;
	/** The page the task starts on (`/bench/…`, or `control.html`). */
	page: string;
	/** The calls it needs. */
	calls: number;
	/** What the calls are, for the table. */
	which: string;
	play(player: Player): Promise<void>;
}

const named = (role: string, name: string) => ({ role, name });

/** The dialog was saved with `value` in the field `name` (bench/dialog.html). */
async function saved(p: Player, name: string, value: string): Promise<void> {
	const found = await p.page(`window.saved?.[${JSON.stringify(name)}]`);
	if (found !== value) throw new Error(`saved ${name}: ${String(found)}`);
}

export const IDEAL_TASKS: IdealTask[] = [
	{
		task: "a ten-field form filled in and sent, the confirmation read",
		page: "bench/form.html",
		calls: 3,
		which:
			"a snapshot; the fields, until an Allow for “I accept the terms” ends the batch; the button, after a second Allow",
		async play(p) {
			await p.act(
				[
					{ type: await p.ref("First name"), text: "Ada" },
					{ type: await p.ref("Last name"), text: "Keller" },
					{ type: await p.ref("E-mail"), text: "ada@example.com" },
					{ type: await p.ref("Phone"), text: "+41 44 000 00 00" },
					{ select: await p.ref("Country"), values: ["Switzerland"] },
					{ type: await p.ref("Birth date"), text: "1990-12-10" },
					{ click: await p.ref("Pro") },
					{ click: await p.ref("Blue") },
					{ type: await p.ref("Comment"), text: "Hello" },
					{ click: await p.ref("I accept the terms") },
					{ click: await p.ref("Create account") },
				],
				true,
			);
			await p.see(/CN-4711/);
		},
	},
	{
		task: "a wizard's first two steps, what the third says",
		page: "bench/wizard.html",
		calls: 2,
		which: "a snapshot; every step, the later ones by role and name",
		async play(p) {
			await p.act([
				{ type: await p.ref("Name"), text: "Ada Keller" },
				{ type: await p.ref("Street"), text: "Seestrasse 1" },
				{ type: await p.ref("Postcode"), text: "8000" },
				{ type: await p.ref("City"), text: "Zürich" },
				{ click: await p.ref("Next") },
				{ click: named("radio", "Express (next day)") },
				{ click: named("button", "Next") },
			]);
			await p.see(/Lamp model 100, CHF 9\.90/);
		},
	},
	{
		task: "a dialog opened, a field in it filled in, saved",
		page: "bench/dialog.html",
		calls: 2,
		which: "a snapshot; every step, the dialog's by role and name",
		async play(p) {
			await p.act([
				{ click: await p.ref("Edit shipping profile") },
				{ type: named("textbox", "Company name"), text: "Lamp Studio GmbH" },
				{ click: named("button", "Save profile") },
			]);
			await saved(p, "company-name", "Lamp Studio GmbH");
		},
	},
	{
		task: "a dialog opened, a field chosen by what it says, saved",
		page: "bench/dialog.html",
		calls: 3,
		which: "a snapshot; the click, answered with the dialog; the rest",
		async play(p) {
			await p.act([{ click: await p.ref("Edit shipping profile") }]);
			await p.act([
				{ type: await p.ref("Tape colour"), text: "brown" },
				{ click: await p.ref("Save profile") },
			]);
			await saved(p, "tape-colour", "brown");
		},
	},
	{
		task: "an entry of a single-page app's menu, then a field of its view",
		page: "bench/spa.html",
		calls: 3,
		which: "a snapshot; the click, answered with the view; the field",
		async play(p) {
			await p.act([{ click: await p.ref("Pricing and availability") }]);
			await p.act([{ type: await p.ref("Base price"), text: "9.90" }]);
			if (
				(await p.page("document.querySelector('[name=base-price]').value")) !==
				"9.90"
			)
				throw new Error("the price is not there");
		},
	},
	{
		task: "a click after a reload, with the reference from before",
		page: "control.html",
		calls: 2,
		which: "the click, answered with the page as it is now; the click",
		async play(p) {
			await p.call("browser_snapshot");
			p.calls = 0;
			await p
				.page("(() => { window.beforeReload = true; location.reload(); })()")
				.catch(() => {});
			for (let i = 0; ; i++) {
				const fresh = await p
					.page<boolean>(
						'window.beforeReload !== true && document.readyState === "complete"',
					)
					.catch(() => false);
				if (fresh) break;
				if (i > 100) throw new Error("the page did not reload");
				await Bun.sleep(50);
			}
			for (let i = 0; (await p.page<number>("controlState.count")) !== 1; i++) {
				if (i > 3) throw new Error("not clicked");
				await p.call("browser_act", {
					page: p.key,
					steps: [{ click: await p.ref("Add one") }],
				});
			}
		},
	},
	{
		task: "a click on the page navigate goes to",
		page: "bench/form.html",
		calls: 2,
		which: "navigate, answered with the page's outline; the click",
		async play(p) {
			await p.call("navigate", { url: "/control.html?again" });
			await p.act([{ click: await p.ref("Add one") }]);
		},
	},
	{
		task: "a text that takes 7 s",
		page: "control.html",
		calls: 1,
		which: "one wait_for",
		async play(p) {
			await p.page(
				'(() => { setTimeout(() => { const e = document.createElement("p"); e.textContent = "Report ready"; document.body.append(e); }, 7000); })()',
			);
			await p.act([{ wait_for: "Report ready", timeout: 15 }]);
		},
	},
];

/** The table, as Markdown, for the test's output. */
export const taskTable = (rows: (IdealTask & { needed: number })[]): string =>
	[
		"| Task | Calls | Recorded | Which |",
		"| --- | ---: | ---: | --- |",
		...rows.map((r) => `| ${r.task} | ${r.needed} | ${r.calls} | ${r.which} |`),
	].join("\n");
