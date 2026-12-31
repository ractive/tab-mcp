/** The quick names and lookups (`names.ts`, `linesNamed`) give what the slow ways give. */

import { describe, expect, test } from "bun:test";
import { quickName } from "../src/control/names.ts";
import { linesNamed, Refs } from "../src/control/outline.ts";
import { $, testPages } from "./control-dom.ts";
import { compare } from "./same-as-before.ts";

const { page } = testPages();
const plain = { layout: false } as const;

describe("names without the library", () => {
	test("the same as the library's, on every kind of content", () => {
		const document = page(`
			<table><caption>Files</caption><tr><td>Mon <b>8</b>:00</td><td><button aria-label="Edit"><svg><path></path></svg></button></td><td><img alt="Logo"> x</td><td><img alt=""></td></tr>
			<tr><th>Sum</th><td><input value="3"></td><td><select><option>One</option><option selected>Two</option></select></td><td><table><caption>In</caption><tr><td>1</td></tr></table></td></tr></table>
			<ul><li>A<div>B</div>C</li><li>A<span>B</span>C</li><li title="Tip"></li><li><span hidden>no</span>yes</li><li><span aria-hidden="true">no</span>yes</li></ul>
			<button title="Tip"></button><button title="Tip">Text</button><button><span aria-label="Inner"></span></button><button aria-labelledby="t">x</button>
			<button><span style="display:none">no</span>go<span style="visibility:hidden">no</span></button>
			<a href="#"> many   spaces <i>and
			lines</i></a><a>no link</a><a href="#"><div>One</div><div>Two</div></a>
			<h2 id="t">Head<br>line</h2><h3><button aria-label="Own">Words</button></h3><h3><a href="#" aria-label="Own">Words</a></h3>
			<label for="b">Label</label><button id="b">Labelled</button><div role="button">Do<div role="menu">M</div></div>
			<div role="row"><div role="cell">1</div><div role="cell"><div role="textbox">v</div></div></div>
			<div role="tab" aria-label="  T  "></div><p title="P">text</p><p aria-label="L">text</p><section aria-label="S"></section><div role="heading"><svg><title>In svg</title></svg></div>
			<button><svg aria-label="Icon"></svg></button><button><svg><g aria-label="Deep"></g></svg></button><div role="menuitem"><!-- c -->Go<slot>s</slot></div><fieldset><legend>Leg</legend></fieldset><summary>Sum</summary>
			<div role="paragraph" aria-label="Continue">Delete account</div><code role="code" title="Tip">x</code><strong role="strong" aria-label="L">x</strong><div role="none" aria-label="L">x</div>
			<table><tr><td><button role="checkbox" id="k"></button></td></tr></table><label for="k">Invoice 7</label><button><svg><foreignObject><img alt="Print"></foreignObject></svg></button>`);
		const { quick, all, different } = compare(document, plain);
		expect(different).toEqual([]);
		expect(quick / all).toBeGreaterThan(0.6);
	});

	test("it leaves what has rules of its own to the library", () => {
		const document = page(
			`<input id="a"><button id="b" aria-labelledby="c">x</button><p id="c">t</p><button id="d"><input></button><button id="e" style="display:none">x</button>`,
		);
		for (const id of ["a", "b", "d", "e"])
			expect(quickName($(document, `#${id}`))).toBeUndefined();
	});
});

describe("a role and name found without reading the page", () => {
	const find = (document: Document, role: string, name: string) =>
		linesNamed(document, role, name, new Refs(), plain)?.found.map(
			(line) => line.element?.id,
		);

	test("the shown ones, in shadow roots too; none that is hidden", () => {
		const document = page(
			`<button id="a">Save</button><div hidden><button id="b">Save</button></div><div id="host"></div><summary id="s">More</summary><div role="menuitem" id="m">Save</div>`,
		);
		const shadow = $(document, "#host").attachShadow({ mode: "open" });
		shadow.innerHTML = `<button id="c">save</button>`;
		expect(find(document, "button", "Save")).toEqual(["a", "c"]);
		expect(find(document, "menuitem", "save")).toEqual(["m"]);
		expect(find(document, "button", "More")).toEqual(["s"]);
		expect(find(document, "button", "Send")).toEqual([]);
	});

	test("only the outline tells: one in a picture, on or outside the body, in a card that is a drawn box; a list box's options are found", () => {
		const document = page(
			`<svg><g role="button" tabindex="0" aria-label="Zoom" id="z"></g></svg><div onclick="x()"><input type="checkbox" style="opacity:0"><h3>Pro</h3></div><div role="listbox"><div role="option" id="o">Two</div></div>`,
		);
		expect(find(document, "button", "Zoom")).toBeUndefined();
		expect(find(document, "heading", "Pro")).toBeUndefined();
		expect(find(document, "option", "Two")).toEqual(["o"]);
		const outside = document.createElement("button");
		outside.textContent = "Outside";
		document.documentElement.append(outside);
		expect(find(document, "button", "Outside")).toBeUndefined();
	});

	test("only the outline tells: another role, one in another control, many of the name", () => {
		const document = page(
			`<div role="checkbox" id="x">Yes</div><a href="#"><button>In</button></a>${"<button>Row</button>".repeat(9)}`,
		);
		expect(find(document, "checkbox", "Yes")).toBeUndefined();
		expect(find(document, "clickable", "Yes")).toBeUndefined();
		expect(find(document, "button", "In")).toBeUndefined();
		expect(find(document, "button", "Row")).toBeUndefined();
	});
});
