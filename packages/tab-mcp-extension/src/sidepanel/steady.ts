/**
 * A text that changes with a click while nothing around it moves (owner,
 * 2026-12-22): the box also keeps room for the other text it can show, unseen
 * (`.steady` in style.css, which draws `data-room`; no screen reader reads it).
 */

/** An armed button's label: never wider than the label it had. */
export const SURE = "Sure?";

/**
 * Button `button` says `label` and is as wide as with `base`, its usual
 * label: a second click finds it where the first one was.
 */
export function steadyLabel(
	button: HTMLButtonElement,
	label: string,
	base: string,
): void {
	if (label === base) return;
	const text = document.createElement("span");
	text.textContent = label;
	button.replaceChildren(text);
	button.classList.add("steady");
	button.dataset["room"] = base;
}
