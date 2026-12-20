/**
 * The extension's own elements in a page (browser control's frame,
 * iteration 57): not the page's, so no snapshot, wait, difference or hit
 * test counts them.
 */

const OWN = new WeakSet<Node>();

/** Mark `node` as the extension's own. */
export function markOwn(node: Node): void {
	OWN.add(node);
}

/** Whether `node` is one of the extension's own elements. */
export function isOwn(node: Node | null | undefined): boolean {
	return node !== null && node !== undefined && OWN.has(node);
}
