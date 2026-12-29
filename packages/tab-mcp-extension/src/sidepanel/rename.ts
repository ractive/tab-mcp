/**
 * Renaming a row of a list in place: a browser under "Your browsers", an AI
 * app under "AI apps". Its "Rename" puts a field with Save and Cancel in the
 * row, one row of a list at a time.
 */

/** One row of the list, as `RowRename.show` draws it. */
export interface RenameRow {
	id: string;
	/** What marks the row while its field shows (`li.dataset`). */
	data?: Record<string, string>;
	/** The name shown now, which the field starts with. */
	name: string;
	/** Shown in the field while it is empty: what an empty name goes back to. */
	placeholder?: string;
	/** Save was clicked, with the field's text, trimmed. */
	save(label: string): void;
	/** The row without the field. */
	row(): HTMLElement;
}

export class RowRename {
	readonly #list: HTMLElement;
	readonly #redraw: () => void;
	#id: string | undefined;
	/** The row with the field, once drawn. */
	#row: HTMLElement | undefined;
	/** The row's height before: the field takes no less, so that nothing under it moves. */
	#height = 0;

	constructor(list: HTMLElement, redraw: () => void) {
		this.#list = list;
		this.#redraw = redraw;
	}

	/** "Rename" of the row `li`, which `id` names. */
	button(id: string, li: HTMLElement, data: string): HTMLButtonElement {
		const b = document.createElement("button");
		b.type = "button";
		b.className = "small";
		b.textContent = "Rename";
		b.dataset[data] = id;
		b.addEventListener("click", () => {
			this.#id = id;
			this.#row = undefined;
			this.#height = li.offsetHeight;
			this.#redraw();
		});
		return b;
	}

	#stop(): void {
		this.#id = undefined;
		this.#row = undefined;
		this.#redraw();
	}

	#form(row: RenameRow): HTMLElement {
		const li = document.createElement("li");
		Object.assign(li.dataset, row.data);
		const form = document.createElement("form");
		form.className = "member-rename";
		const input = document.createElement("input");
		input.type = "text";
		input.value = row.name;
		input.maxLength = 64;
		if (row.placeholder !== undefined) input.placeholder = row.placeholder;
		input.setAttribute("aria-label", `New name for ${row.name}`);
		const save = document.createElement("button");
		save.type = "submit";
		save.className = "small strong";
		save.textContent = "Save";
		const cancel = document.createElement("button");
		cancel.type = "button";
		cancel.className = "small";
		cancel.textContent = "Cancel";
		cancel.addEventListener("click", () => this.#stop());
		form.append(input, save, cancel);
		form.addEventListener("submit", (event) => {
			event.preventDefault();
			row.save(input.value.trim());
			this.#stop();
		});
		li.append(form);
		li.style.minHeight = `${this.#height}px`;
		queueMicrotask(() => input.focus());
		return li;
	}

	/**
	 * Draw the list's rows anew. The one being renamed is not touched, only
	 * the rows around it: a state that comes meanwhile (a member online, a
	 * notice) must not take away the draft, the focus (in the field, on Save
	 * or Cancel) or what an input method is composing, as moving it in the
	 * document would.
	 */
	show(rows: RenameRow[]): void {
		const at = rows.findIndex((r) => r.id === this.#id);
		const kept = at === -1 ? undefined : this.#row;
		if (kept?.parentNode !== this.#list) {
			if (at === -1) this.#id = undefined;
			this.#row = undefined;
			this.#list.replaceChildren(
				...rows.map((r, i) => {
					if (i !== at) return r.row();
					this.#row = this.#form(r);
					return this.#row;
				}),
			);
			return;
		}
		for (const li of [...this.#list.children]) if (li !== kept) li.remove();
		kept.before(...rows.slice(0, at).map((r) => r.row()));
		kept.after(...rows.slice(at + 1).map((r) => r.row()));
	}
}

/**
 * The rows of `within` are made anew: a keyboard user's focus goes back to
 * the same button (its first `data-` attribute) with the function returned.
 */
export function focusKeeper(within: HTMLElement): () => void {
	const active = document.activeElement;
	const [key, value] =
		active instanceof HTMLElement && within.contains(active)
			? (Object.entries(active.dataset)[0] ?? [])
			: [];
	return () => {
		if (key === undefined) return;
		const attribute = `data-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
		within
			.querySelector<HTMLElement>(`[${attribute}="${CSS.escape(value ?? "")}"]`)
			?.focus();
	};
}
