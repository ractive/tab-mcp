/**
 * For the browser tests of both browsers: what the user's own clicks in the
 * panel move greys no switch (owner, 2026-12-22): the first click on a tool's
 * "Details" after the tools' fold was opened, and "Always allow all tools on
 * <host>", which moves nothing either. Only a real layout shows it, at a side
 * panel's widths.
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
	for (const width of ["345px", "420px"]) {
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
	look.disconnect();
	fold.open = was.open;
	document.body.style.width = was.width;
	return { switches: fold.querySelectorAll("input.offer").length > 0, opened, closed, moved, allowed: allow.checked, seen };
})()`;

/** What it answers when all is well. */
export const NOTHING_GREYED = {
	switches: true,
	opened: true,
	closed: true,
	moved: [],
	allowed: false,
	seen: {},
};
