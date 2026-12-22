/**
 * Where controls of the panel are, to see whether they moved under the
 * pointer since the last look (ES 5): what shows, and at which height.
 */
export interface Place {
	/** What shows there: another button came, or it went. */
	what: string;
	/** Its height in the panel. */
	where: string;
}

/** Before the first look. */
export const NOWHERE: Place = { what: "", where: "" };

/** Since `was`: nothing, the same controls moved, or others came. */
export function change(was: Place, is: Place): "none" | "moved" | "other" {
	if (was.what !== is.what) return "other";
	return was.where === is.where ? "none" : "moved";
}
