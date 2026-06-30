/**
 * Error-presentation helpers.
 *
 * Node's `fetch` rejects with a terse `TypeError: fetch failed` and stashes the
 * real reason (DNS, connection refused, proxy rejection, ...) on `error.cause`.
 * Printing only `error.message` therefore hides the actionable detail and makes
 * failures look "silent". These helpers walk the `cause` chain so the real
 * reason is always surfaced.
 */

/** Treat as noise: surface messages that carry no diagnostic value on their own. */
const USELESS_MESSAGES = new Set(["fetch failed", ""]);

/**
 * One-line, user-facing message: the top error message plus any additional
 * `cause` messages not already contained in it.
 */
export function formatErrorMessage(error: unknown): string {
	if (!(error instanceof Error)) {
		return String(error);
	}
	let message = error.message || String(error);
	const seen = new Set<unknown>([error]);
	let cause: unknown = (error as { cause?: unknown }).cause;
	while (cause && !seen.has(cause)) {
		seen.add(cause);
		const msg =
			cause instanceof Error
				? cause.message
				: typeof cause === "string"
					? cause
					: "";
		if (msg && !USELESS_MESSAGES.has(msg) && !message.includes(msg)) {
			message += `: ${msg}`;
		}
		cause =
			cause instanceof Error ? (cause as { cause?: unknown }).cause : undefined;
	}
	return message;
}

/**
 * Verbose, multi-line detail: full stack of the error and each `cause` in the
 * chain. Used when `--verbose` is set or for fatal, unexpected errors.
 */
export function formatErrorDetail(error: unknown): string {
	if (!(error instanceof Error)) {
		return String(error);
	}
	let detail = error.stack ?? error.message;
	const seen = new Set<unknown>([error]);
	let cause: unknown = (error as { cause?: unknown }).cause;
	while (cause && !seen.has(cause)) {
		seen.add(cause);
		const causeDetail =
			cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
		detail += `\n  caused by: ${causeDetail}`;
		cause =
			cause instanceof Error ? (cause as { cause?: unknown }).cause : undefined;
	}
	return detail;
}
