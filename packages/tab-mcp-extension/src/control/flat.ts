/**
 * The flat tree, as the page shows it (finding 12 of iteration 59): a
 * slotted node under the slot it shows in, a shadow root's content under
 * its host. One set of rules for the outline, the risk check and the
 * engine, where there were three. Open shadow roots only: a closed one's
 * content is the page's own.
 */

/**
 * The parent in the flat tree: the slot a slotted node shows in, else the
 * parent, a shadow root's host in place of the root.
 */
export function flatParent(node: Node): Node | null {
	const slot = (node as Element).assignedSlot;
	if (slot) return slot;
	const parent: Node | null = node.parentNode;
	return parent?.nodeType === 11
		? ((parent as ShadowRoot).host ?? null)
		: parent;
}

/** The parent element in the flat tree (`flatParent`), none above the root element. */
export function flatParentElement(element: Element): Element | null {
	const parent = flatParent(element);
	return parent?.nodeType === 1 ? (parent as Element) : null;
}

/** `document` and the pages its frame is in, up to the tab's own (all of one origin). */
export function documentsUp(document: Document): Document[] {
	const all = [document];
	for (;;) {
		const frame = all.at(-1)?.defaultView?.frameElement;
		if (!frame) return all;
		all.push(frame.ownerDocument);
	}
}

/**
 * The documents and shadow roots whose changes may show or hide `element`:
 * those of everything it is in in the flat tree (a slot's shadow root too),
 * from the inside out, up to the tab's own page.
 */
export function rootsUp(element: Element): (Document | ShadowRoot)[] {
	const all = new Set<Document | ShadowRoot>();
	for (let node: Element | null | undefined = element; node; ) {
		const root = node.getRootNode();
		if (root.nodeType === 9 || root.nodeType === 11)
			all.add(root as Document | ShadowRoot);
		node =
			flatParentElement(node) ?? node.ownerDocument.defaultView?.frameElement;
	}
	return [...all];
}

/** `closest` in the flat tree. */
export function closestFlat(
	element: Element,
	selector: string,
): Element | null {
	for (let node: Node | null = element; node; node = flatParent(node))
		if (node.nodeType === 1 && (node as Element).matches(selector))
			return node as Element;
	return null;
}

/** Whether `inner` is `outer` or inside it in the flat tree. */
export function inFlat(inner: Node, outer: Node): boolean {
	for (let node: Node | null = inner; node; node = flatParent(node))
		if (node === outer) return true;
	return false;
}

/**
 * The elements under `root` that match `selector`, in its tree and in
 * every open shadow root below it (its own included): `querySelectorAll`
 * in the flat tree. Tree order within each root, the roots one after the
 * other.
 */
export function queryFlat(
	root: Element | Document | ShadowRoot,
	selector: string,
): Element[] {
	const found: Element[] = [];
	// One pass over each root's elements: its matches, and the roots below.
	const visit = (scope: Element | Document | ShadowRoot) => {
		for (const element of scope.querySelectorAll("*")) {
			if (element.matches(selector)) found.push(element);
			if (element.shadowRoot) visit(element.shadowRoot);
		}
	};
	visit(root);
	const own = (root as Element).shadowRoot;
	if (own) visit(own);
	return found;
}

/**
 * The element with `id` as `element` refers to it (`for`,
 * `aria-labelledby`): in its own tree (a shadow root's), else in the
 * document.
 */
export function byId(element: Element, id: string): Element | null {
	const root = element.getRootNode() as Document | ShadowRoot;
	const own =
		typeof root.getElementById === "function" ? root.getElementById(id) : null;
	return own ?? element.ownerDocument.getElementById(id);
}

/** The form fields a value is read from. */
const FIELDS = "input, select, textarea";

/**
 * The fields of `form` as the page shows it: its own (`elements`, also
 * those `form=` puts in it), and those in shadow roots inside it, which
 * belong to no form (a design system's text field in a form of the
 * page's). A field another form owns is not one of them.
 */
export function formFields(form: HTMLFormElement): Element[] {
	const fields: Element[] = Array.from(form.elements);
	const root = form.getRootNode();
	// Form association is within a tree: one in another root is never in `elements`.
	for (const field of queryFlat(form, FIELDS))
		if (
			field.getRootNode() !== root &&
			(field as HTMLInputElement).form == null
		)
			fields.push(field);
	return fields;
}

/** The fields inside `container` in the flat tree. */
export const fieldsIn = (container: Element): Element[] =>
	queryFlat(container, FIELDS);
