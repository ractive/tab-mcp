/** The sign-in page's script (`signin-page.ts`). */

import { finishSignIn } from "./signin-page.ts";

void finishSignIn({
	document,
	location,
	history,
	send: (message) => chrome.runtime.sendMessage(message),
});
