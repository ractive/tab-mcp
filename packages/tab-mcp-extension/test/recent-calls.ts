/**
 * "Recent activity" (DEC-226) in a real panel, the same check in Chrome and in
 * Firefox: after an AI app's read-only call and one the user declined, the
 * section under the tab lists both at once (iteration 61: the last three in
 * sight, no click), newest first, with how each went, the AI app, the site
 * and the arguments.
 */

import { expect } from "bun:test";

interface Row {
	tool: string;
	outcome: string;
	who: string;
	args: string;
}

const ROWS = `[...document.querySelectorAll("#calls-list > li")].map((li) => ({
	tool: li.querySelector(".call-tool").textContent,
	outcome: li.querySelector(".call-outcome").firstChild.textContent,
	who: li.children[2].textContent,
	args: li.querySelector(".call-args").textContent,
}))`;

type Eval = <T>(expression: string) => Promise<T>;

/**
 * `greet` makes a read-only call (`page_get_greeting` with `{"name":"Ada"}`),
 * `decline` one of `page_place_order` with `{"item":"tea"}` the user
 * declines. `host`: the page's.
 * `app`: the AI app as the relay lists it, when it does.
 */
export async function listsTheCalls(
	panel: Eval,
	greet: () => Promise<unknown>,
	decline: () => Promise<unknown>,
	host: string,
	app?: { name: string; host: string },
): Promise<void> {
	await greet();
	await decline();
	const done = (rows: Row[]) =>
		rows[0]?.tool === "page_place_order" &&
		rows[0]?.outcome === "Not allowed by you" &&
		rows[1]?.tool === "page_get_greeting" &&
		rows[1]?.outcome === "Ran";
	const end = Date.now() + 10_000;
	let rows: Row[] = [];
	for (;;) {
		rows = await panel<Row[]>(ROWS);
		if (done(rows)) break;
		if (Date.now() > end)
			throw new Error(`the section never listed both: ${JSON.stringify(rows)}`);
		await Bun.sleep(50);
	}
	const [declined, greeted] = rows;
	// With the AI app listed, as the AI access card lists it: its name, then
	// its host. Unlisted (the relay did not announce it), its host alone.
	const who = app ? `${app.name} ${app.host} · on ${host}` : undefined;
	expect(declined?.args).toBe('{"item":"tea"}');
	expect(greeted?.args).toBe('{"name":"Ada"}');
	for (const row of [declined, greeted])
		if (who !== undefined) expect(row?.who).toBe(who);
		else expect(row?.who).toEndWith(` · on ${host}`);
	// The short list, one line each (who made the call left out), and "All N"
	// only past three calls (earlier tests of the same panel made some).
	const [all, short, display, count] = await panel<
		[string | null, boolean, string, number]
	>(
		`[document.getElementById("calls-all").hidden ? null : document.getElementById("calls-all").textContent, document.getElementById("calls-list").hasAttribute("data-short"), getComputedStyle(document.querySelector("#calls-list .call-who")).display, document.querySelectorAll("#calls-list > li").length]`,
	);
	expect([all, short, display]).toEqual([
		count > 3 ? `All ${count}` : null,
		true,
		"none",
	]);
}
