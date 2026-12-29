import { expect, test } from "bun:test";
import { browserOf } from "../src/oauth/user-agent.ts";

const WEBKIT = "AppleWebKit/537.36 (KHTML, like Gecko)";
const MAC = "Macintosh; Intel Mac OS X 10_15_7";
const WINDOWS = "Windows NT 10.0; Win64; x64";

test.each([
	[
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:146.0) Gecko/20100101 Firefox/146.0",
		"Firefox on macOS",
	],
	[
		`Mozilla/5.0 (${WINDOWS}) ${WEBKIT} Chrome/156.0.0.0 Safari/537.36`,
		"Chrome on Windows",
	],
	[
		`Mozilla/5.0 (${WINDOWS}) ${WEBKIT} Chrome/156.0.0.0 Safari/537.36 Edg/156.0.0.0`,
		"Edge on Windows",
	],
	[
		`Mozilla/5.0 (${MAC}) ${WEBKIT} Chrome/156.0.0.0 Safari/537.36 OPR/120.0.0.0`,
		"Opera on macOS",
	],
	[
		`Mozilla/5.0 (${MAC}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15`,
		"Safari on macOS",
	],
	[
		"Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/156.0.0.0 Mobile/15E148 Safari/604.1",
		"Chrome on iOS",
	],
	[
		`Mozilla/5.0 (Linux; Android 10; K) ${WEBKIT} SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36`,
		"Samsung Internet on Android",
	],
	[
		`Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${WEBKIT} Chrome/156.0.0.0 Safari/537.36`,
		"Chrome on ChromeOS",
	],
	[
		"Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0",
		"Firefox on Linux",
	],
	["Firefox/146.0 <b>secret</b>", "Firefox"],
])("%s", (userAgent, name) => {
	expect(browserOf(userAgent)).toBe(name);
});

test("a header that names no browser, or a window inside an app, says nothing", () => {
	for (const userAgent of [
		null,
		"",
		"curl/8.9.1",
		"Bun/1.5.0",
		`Mozilla/5.0 (${MAC}) ${WEBKIT} SomeApp/1.0 Chrome/156.0.0.0 Electron/40.0.0 Safari/537.36`,
		`Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) ${WEBKIT} Version/4.0 Chrome/156.0.0.0 Mobile Safari/537.36`,
	])
		expect(browserOf(userAgent)).toBeUndefined();
});
