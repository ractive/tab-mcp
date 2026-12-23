/**
 * Notes in a tab's pages how far they are scrolled when a screenshot is
 * taken (`control/view.ts`), so that a point read off the picture is
 * refused once something else has scrolled there.
 */

import { VIEW_GLOBAL } from "../control/protocol.ts";
import { keepView, noteView } from "../control/view.ts";

/** A page that does not answer holds a screenshot up no longer than this, twice. */
const NOTE_MS = 500;
/** How long noting may keep a page busy; it takes 5 to 40 ms, on a page of 100,000 elements 200 ms. */
const NOTE_BUDGET_MS = 300;

/** Until `work` is done, or failed, at most `ms`. */
async function atMost(work: Promise<unknown>, ms: number): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		await Promise.race([
			work.catch(() => {}),
			new Promise<void>((resolve) => {
				timer = setTimeout(resolve, ms);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Note the view of every page in tab `tabId`, for a picture taken right
 * after. The function it returns makes it the one points are checked
 * against, once the AI app gets the picture: a failed screenshot leaves the
 * older picture's. A page that noted its view later than that may have
 * scrolled after the picture was taken, so it keeps none.
 */
export async function noteShown(
	tabId: number,
	ms = NOTE_MS,
): Promise<() => Promise<void>> {
	const run = crypto.randomUUID();
	const everywhere = {
		target: { tabId, allFrames: true },
		injectImmediately: true,
	};
	await atMost(
		chrome.scripting.executeScript({
			...everywhere,
			func: noteView,
			args: [VIEW_GLOBAL, run, NOTE_BUDGET_MS],
		}),
		ms,
	);
	const until = Date.now();
	return () =>
		atMost(
			chrome.scripting.executeScript({
				...everywhere,
				func: keepView,
				args: [VIEW_GLOBAL, run, until],
			}),
			ms,
		);
}
