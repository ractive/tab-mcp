/**
 * Sliders for browser control: a range input, whose value is set, and an
 * element with the slider role, which the page moves on its keys (the ARIA
 * pattern: arrows a step, Page Up and Page Down a larger one) and which
 * says where it is in `aria-valuenow`.
 */

/** A range input. */
export const isRange = (element: Element): element is HTMLInputElement =>
	element.localName === "input" &&
	(element.getAttribute("type") ?? "").trim().toLowerCase() === "range";

/** A plain number ("6000", "-2.5"); undefined for any other text. */
export function plainNumber(
	text: string | null | undefined,
): number | undefined {
	const trimmed = (text ?? "").trim();
	return /^-?\d{1,15}(\.\d{1,10})?$/.test(trimmed)
		? Number(trimmed)
		: undefined;
}

/** A number a page's attribute has, as HTML and ARIA write them (".1", "3e2", 0.30000000000000004). */
export function pageNumber(
	text: string | null | undefined,
): number | undefined {
	const trimmed = (text ?? "").trim();
	if (!/^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(trimmed)) return undefined;
	const number = Number(trimmed);
	return Number.isFinite(number) ? number : undefined;
}

/** `value` without what adding steps of 0.1 leaves, for an answer. */
export const shownNumber = (value: number): number =>
	Number(value.toPrecision(12));

/** The slider a step names: `element` itself, or the range input in it. */
export function sliderOf(element: Element, role: string): Element | undefined {
	if (isRange(element)) return element;
	if (role !== "slider") return undefined;
	return element.querySelector("input[type=range]") ?? element;
}

/** The lowest and highest value of a slider, where it says so. */
export function sliderEnds(slider: Element): { min?: number; max?: number } {
	const range = isRange(slider);
	// A range input goes from 0 to 100 unless it says otherwise; a slider role does too (ARIA).
	const end = (attribute: string, otherwise: number) =>
		pageNumber(slider.getAttribute(attribute)) ??
		(slider.hasAttribute(attribute) && !range ? undefined : otherwise);
	const min = end(range ? "min" : "aria-valuemin", 0);
	const max = end(range ? "max" : "aria-valuemax", 100);
	return {
		...(min === undefined ? {} : { min }),
		...(max === undefined ? {} : { max }),
	};
}

/** Equal but for what adding steps of 0.1 leaves. */
export const sameValue = (a: number, b: number): boolean =>
	Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** Where a key moves a range input to, as a browser does; undefined: the key does not move it. */
export function rangeAfterKey(
	range: HTMLInputElement,
	key: string,
	rtl: boolean,
): number | undefined {
	const { min = 0, max = 100 } = sliderEnds(range);
	const now = Number(range.value);
	const said = pageNumber(range.getAttribute("step"));
	const step =
		said !== undefined && said > 0
			? said
			: range.getAttribute("step")?.trim().toLowerCase() === "any"
				? (max - min) / 100
				: 1;
	const page = Math.max(step, (max - min) / 10);
	const moves: Record<string, number> = {
		ArrowUp: now + step,
		ArrowDown: now - step,
		ArrowRight: rtl ? now - step : now + step,
		ArrowLeft: rtl ? now + step : now - step,
		PageUp: now + page,
		PageDown: now - page,
		Home: min,
		End: max,
	};
	const to = moves[key];
	return to === undefined
		? undefined
		: Math.max(min, Math.min(Math.max(min, max), Number(to.toFixed(10))));
}
