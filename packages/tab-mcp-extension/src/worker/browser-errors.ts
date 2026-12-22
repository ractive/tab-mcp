/**
 * What the browsers' own error messages mean to the worker: there is no
 * code to read, only the text. Each is provoked in a real Chrome and, where
 * it has one, Firefox by the browser tests (`browserErrors`,
 * `documentErrors` in test/acting.ts), so that a new wording fails there by
 * name instead of taking a worse path without a word.
 */

const textOf = (error: unknown) =>
	error instanceof Error ? error.message : String(error);

/**
 * The document a call names is gone from its tab: a reload, another page.
 * Chrome: "No document with id … in tab with id …"; Firefox names none.
 */
export const documentIsGone = (error: unknown): boolean =>
	/no document with id/i.test(textOf(error));

/**
 * A capture failed for want of `<all_urls>` or `activeTab`. Chrome:
 * "Either the '<all_urls>' or 'activeTab' permission is required.";
 * Firefox: "Missing activeTab permission".
 */
export const wantsAccess = (error: unknown): boolean =>
	/activeTab|all_urls|permission/i.test(textOf(error));

/**
 * The extension has no access to the tab's page (another site, a browser
 * page). Chrome: "Cannot access contents of the page. …must request
 * permission…", "Cannot access a chrome:// URL"; Firefox: "Missing host
 * permission for the tab".
 */
export const noAccessToPage = (error: unknown): boolean =>
	/permission|cannot access|missing host/i.test(textOf(error));
