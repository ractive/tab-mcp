/**
 * What a page tool's WebMCP hints mean to the extension (DEC-245). The
 * extension plays the browser's part for WebMCP, so it follows the draft
 * (https://webmachinelearning.github.io/webmcp/):
 *
 * - Every hint defaults to false (§4.3.1 `ToolAnnotations`; §3 "annotations":
 *   each item "initially false"). A tool without hints is an ordinary tool.
 * - `consequentialHint`: "executing the tool will result in consequential
 *   actions that are significant, real-world, or non-reversible" (§4.3.1),
 *   the signal for "mandatory user confirmation prompts before executing
 *   high-stakes tools" (§6.4.5). The extension asks the user before every
 *   call, unless "Always allow all tools on <host>" is on (DEC-237).
 * - `readOnlyHint`: "does not modify any state and only reads data"
 *   (§4.3.1). It runs without a question.
 * - Neither: the extension does not ask; the AI app decides, from the MCP
 *   annotations it gets (`destructiveHint: false`).
 * - A tool marked both read-only and consequential says two things that
 *   cannot both hold: it counts as consequential, the reading that asks.
 *
 * Shared by the content script (its check before a call) and the worker.
 */

/** The page's annotations as the content script sends them (`PageTool`). */
export interface Hints {
	readOnlyHint?: boolean;
	consequentialHint?: boolean;
}

/** The tool is consequential (§6.4.5): the extension asks before every call. */
export const consequentialOf = (hints: Hints | undefined): boolean =>
	hints?.consequentialHint === true;

/** The tool only reads: marked read-only and not consequential. */
export const readOnlyOf = (hints: Hints | undefined): boolean =>
	hints?.readOnlyHint === true && !consequentialOf(hints);
