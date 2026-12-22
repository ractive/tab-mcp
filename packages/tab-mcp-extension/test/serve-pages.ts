/**
 * The test pages (`pages/`) for the Firefox tests, on http://localhost (a
 * secure context) of this process: firefox-e2e.ts and firefox-signin.ts
 * with the extension, firefox-engine-smoke.browser.test.ts without it.
 */

import { join } from "node:path";

/** `pages/library.ts` bundled, the client library in it (DEC-207), once. */
let libraryScript: Promise<string> | undefined;
function libraryBundle(): Promise<string> {
	libraryScript ??= Bun.build({
		entrypoints: [join(import.meta.dir, "pages", "library.ts")],
		target: "browser",
		format: "esm",
	}).then((result) => {
		const [output] = result.outputs;
		if (!result.success || output === undefined)
			throw new Error(`the library page did not build: ${result.logs}`);
		return output.text();
	});
	return libraryScript;
}

/** The test pages (and hover.html's stylesheet), on http://localhost (a secure context). */
export function serve() {
	return Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		async fetch(request) {
			const { pathname, searchParams } = new URL(request.url);
			const name = pathname.slice(1);
			// A web page's redirect, as the relay's at the end of a sign-in (DEC-233).
			if (name === "redirect")
				return new Response(null, {
					status: 302,
					headers: { location: searchParams.get("to") ?? "" },
				});
			if (name === "library.js")
				return new Response(await libraryBundle(), {
					headers: { "content-type": "text/javascript; charset=utf-8" },
				});
			const file = Bun.file(join(import.meta.dir, "pages", name));
			if (!/^[a-z]+\.(html|css)$/.test(name) || !(await file.exists()))
				return new Response("not found", { status: 404 });
			return new Response(file, {
				headers: {
					"content-type": name.endsWith(".css")
						? "text/css; charset=utf-8"
						: "text/html; charset=utf-8",
				},
			});
		},
	});
}
