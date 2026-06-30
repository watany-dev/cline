import { describe, expect, it } from "vitest";
import { formatErrorDetail, formatErrorMessage } from "./errors";

describe("formatErrorMessage", () => {
	it("returns the message for a plain error", () => {
		expect(formatErrorMessage(new Error("boom"))).toBe("boom");
	});

	it("appends the underlying cause and skips noise like 'fetch failed'", () => {
		const error = new TypeError("fetch failed", {
			cause: new Error("getaddrinfo ENOTFOUND api.workos.com"),
		});
		expect(formatErrorMessage(error)).toBe(
			"fetch failed: getaddrinfo ENOTFOUND api.workos.com",
		);
	});

	it("does not duplicate a cause already contained in the message", () => {
		const error = new Error("Could not reach api.workos.com: ENOTFOUND", {
			cause: new Error("ENOTFOUND"),
		});
		expect(formatErrorMessage(error)).toBe(
			"Could not reach api.workos.com: ENOTFOUND",
		);
	});

	it("stringifies non-error values", () => {
		expect(formatErrorMessage("nope")).toBe("nope");
	});
});

describe("formatErrorDetail", () => {
	it("includes the cause chain", () => {
		const error = new Error("outer", { cause: new Error("inner") });
		const detail = formatErrorDetail(error);
		expect(detail).toContain("outer");
		expect(detail).toContain("caused by:");
		expect(detail).toContain("inner");
	});
});
