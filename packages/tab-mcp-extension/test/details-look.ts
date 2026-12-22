/**
 * For the browser tests of both browsers: the first click on a tool's
 * "Details" after the tools' fold was opened greys no switch (owner,
 * 2026-12-22). Only a real layout shows it: the list had no place while it
 * was folded, and its place after that is no move.
 */
export const FIRST_DETAILS_CLICK = `(async () => {
	const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
	const fold = document.getElementById("tools-fold");
	const greyed = () => document.querySelectorAll('#tools-fold input[aria-disabled="true"]').length;
	const until = async (what) => { for (let i = 0; i < 60 && !what(); i++) await wait(50); };
	const settled = () => greyed() === 0 && !document.body.hasAttribute("data-quiet");
	const was = fold.open;
	fold.open = false;
	// Something the panel draws while the list is folded: it looks where it is.
	await wait(50);
	document.getElementById("pair-done").click();
	await until(settled);
	fold.querySelector("summary").click();
	await until(() => fold.open);
	await wait(50);
	await until(settled);
	const seen = [];
	const look = new MutationObserver(() => { const n = greyed(); if (n > 0) seen.push(n); });
	look.observe(fold, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-disabled"] });
	const info = () => fold.querySelector("button.info");
	info().click();
	await until(() => fold.querySelector(".tool-description"));
	const opened = fold.querySelector(".tool-details") !== null;
	await wait(150);
	info().click();
	await wait(150);
	look.disconnect();
	const closed = fold.querySelector(".tool-details") === null;
	fold.open = was;
	return { switches: fold.querySelectorAll("input.offer").length > 0, opened, closed, seen };
})()`;

/** What it answers when all is well. */
export const NOTHING_GREYED = {
	switches: true,
	opened: true,
	closed: true,
	seen: [],
};
