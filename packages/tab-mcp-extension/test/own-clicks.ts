/**
 * For the browser tests of both browsers: what the user's own clicks in the
 * panel move greys no switch (owner, 2026-12-22): the first click on a tool's
 * "Details" after the tools' fold was opened, and "Always allow all tools on
 * <host>", which moves nothing either; and a fold opens downwards, its title
 * where it was clicked. Only a real layout shows it, at a side panel's widths.
 */
export const OWN_CLICKS = `(async () => {
	const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
	const fold = document.getElementById("tools-fold");
	const allow = document.getElementById("allow-site");
	const greyed = () => document.querySelectorAll('#tools-fold input[aria-disabled="true"], #sign-out[aria-disabled="true"]').length;
	const until = async (what) => { for (let i = 0; i < 60 && !what(); i++) await wait(50); };
	const settled = () => greyed() === 0 && !document.body.hasAttribute("data-quiet");
	const ready = async () => { await wait(50); await until(settled); };
	const was = { open: fold.open, width: document.body.style.width };
	document.body.style.width = "345px";
	fold.open = false;
	// Something the panel draws while the list is folded: it looks where it is.
	await wait(50);
	document.getElementById("pair-done").click();
	await ready();
	const seen = {};
	let doing = "";
	const look = new MutationObserver(() => { if (greyed() > 0) seen[doing] = greyed(); });
	look.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-disabled"] });
	doing = "unfold";
	fold.querySelector("summary").click();
	await until(() => fold.open);
	await ready();
	const info = () => fold.querySelector("button.info");
	doing = "open Details";
	info().click();
	await until(() => fold.querySelector(".tool-description"));
	const opened = fold.querySelector(".tool-details") !== null;
	await wait(150);
	doing = "close Details";
	info().click();
	await wait(150);
	const closed = fold.querySelector(".tool-details") === null;
	// Where everything the switch could push is: the list, each row, what is under it.
	const tops = () => Object.fromEntries([
		["tools-head", document.getElementById("tools-head")],
		...[...document.querySelectorAll("#tools > li")].map((li) => [li.querySelector("button.info").dataset.details, li]),
		["calls-title", document.getElementById("calls-title")],
	].map(([name, e]) => [name, Math.round(e.getBoundingClientRect().top - fold.getBoundingClientRect().top + fold.offsetTop)]));
	const moved = [];
	const value = document.getElementById("tools-value");
	for (const width of ["310px", "345px", "420px"]) {
		document.body.style.width = width;
		await wait(50);
		document.getElementById("pair-done").click();
		await ready();
		const before = tops();
		for (const on of [true, false]) {
			await ready();
			doing = "Always allow " + (on ? "on" : "off");
			allow.click();
			await until(() => (value.textContent.startsWith("all run")) === on);
			await wait(150);
			const now = tops();
			for (const name of Object.keys(before))
				if (now[name] !== before[name]) moved.push(width + " " + doing + ": " + name + " by " + (now[name] - before[name]));
		}
	}
	// Pin and Unpin: the sentence changes, the title under it stays.
	const pin = document.getElementById("pin");
	const title = () => Math.round(document.getElementById("tab-title").offsetTop);
	for (const width of ["310px", "345px", "420px"]) {
		document.body.style.width = width;
		await wait(50);
		const before = title();
		for (const pinned of ["true", "false"]) {
			await until(() => pin.getAttribute("aria-disabled") !== "true" && !document.body.hasAttribute("data-quiet"));
			pin.click();
			await until(() => pin.dataset.pinned === pinned);
			await wait(50);
			if (title() !== before) moved.push(width + " pinned " + pinned + ": the title by " + (title() - before));
		}
	}
	// Disconnect asks first: its second click finds it where the first was.
	// Only where an AI app is connected with a code (Chrome's test).
	const disconnect = () => document.querySelector("#grants button");
	if (disconnect()) {
		document.body.style.width = "310px";
		const apps = document.getElementById("apps-fold");
		const wasOpen = apps.open;
		apps.open = true;
		const box = () => { const r = disconnect().getBoundingClientRect(); return [r.left, r.top + scrollY, r.width, r.height].map(Math.round).join(" "); };
		await wait(50);
		const usual = box();
		disconnect().click();
		await wait(50);
		if (disconnect().textContent !== "Sure?" || box() !== usual) moved.push(disconnect().textContent + ": " + usual + " to " + box());
		// It goes back by itself after 4 s.
		for (let i = 0; i < 50 && disconnect().textContent === "Sure?"; i++) await wait(100);
		apps.open = wasOpen;
	}
	// A fold opened or closed keeps its title, and all above it, where it is:
	// in a window higher than the panel's content, and in a lower one that is
	// scrolled to the end.
	doing = "folds";
	document.body.style.width = "345px";
	const high = document.createElement("style");
	document.head.append(high);
	const folds = [...document.querySelectorAll("details")].filter((d) => d.getClientRects().length > 0);
	for (const window of ["high", "scrolled"]) {
		high.textContent = window === "high" ? "main { min-height: 3000px !important }" : "";
		scrollTo(0, 0);
		for (const d of folds) {
			const summary = d.querySelector("summary");
			for (let i = 0; i < 2; i++) {
				// As far down as it goes with the title still in sight.
				if (window === "scrolled") {
					scrollTo(0, document.documentElement.scrollHeight);
					summary.scrollIntoView({ block: "nearest" });
				}
				await wait(30);
				const above = [...document.querySelectorAll("section, summary")].filter((e) => e.getClientRects().length > 0 && (e === summary || e.compareDocumentPosition(summary) === Node.DOCUMENT_POSITION_FOLLOWING));
				const at = above.map((e) => Math.round(e.getBoundingClientRect().top));
				const open = d.open;
				summary.click();
				await until(() => d.open !== open);
				await wait(30);
				above.forEach((e, n) => {
					const by = Math.round(e.getBoundingClientRect().top) - at[n];
					if (by !== 0) moved.push(window + ", " + (d.id || summary.textContent) + (open ? " closed: " : " opened: ") + (e.id || e.textContent.slice(0, 30)) + " by " + by);
				});
			}
		}
	}
	high.remove();
	scrollTo(0, 0);
	await ready();
	look.disconnect();
	fold.open = was.open;
	document.body.style.width = was.width;
	return { folds: folds.length > 2, switches: fold.querySelectorAll("input.offer").length > 0, opened, closed, moved, allowed: allow.checked, seen };
})()`;

/** What it answers when all is well. */
export const NOTHING_GREYED = {
	folds: true,
	switches: true,
	opened: true,
	closed: true,
	moved: [],
	allowed: false,
	seen: {},
};
