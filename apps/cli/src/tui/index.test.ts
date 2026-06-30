import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TuiProps } from "./types";

const rendererMock = vi.hoisted(() => ({
	copyToClipboardOSC52: vi.fn(),
	destroy: vi.fn(),
	getPalette: vi.fn(async () => ({
		defaultBackground: null,
		defaultForeground: null,
	})),
	on: vi.fn(),
}));

const rootMock = vi.hoisted(() => ({
	render: vi.fn(),
	unmount: vi.fn(),
}));

const reactMock = vi.hoisted(() => ({
	createRoot: vi.fn(() => rootMock),
}));

vi.mock("@opentui/core", () => ({
	createCliRenderer: vi.fn(async () => rendererMock),
}));

vi.mock("@opentui/react", () => ({
	createRoot: reactMock.createRoot,
}));

vi.mock("./root", () => ({
	Root: () => null,
}));

describe("renderOpenTui", () => {
	const destroyHandlers: Array<() => void> = [];

	beforeEach(() => {
		destroyHandlers.length = 0;
		rendererMock.destroy.mockReset();
		rendererMock.on.mockReset();
		rendererMock.on.mockImplementation((event: string, handler: () => void) => {
			if (event === "destroy") {
				destroyHandlers.push(handler);
			}
			return rendererMock;
		});
		rootMock.render.mockReset();
		rootMock.unmount.mockReset();
		reactMock.createRoot.mockReset();
		reactMock.createRoot.mockReturnValue(rootMock);
	});

	it("destroys the renderer when root creation fails", async () => {
		const { renderOpenTui } = await import("./index");
		reactMock.createRoot.mockImplementationOnce(() => {
			throw new Error("root failed");
		});

		await expect(renderOpenTui({} as TuiProps)).rejects.toThrow("root failed");

		expect(rendererMock.destroy).toHaveBeenCalledTimes(1);
	});

	it("destroys the renderer when initial render fails", async () => {
		const { renderOpenTui } = await import("./index");
		rootMock.render.mockImplementationOnce(() => {
			throw new Error("render failed");
		});

		await expect(renderOpenTui({} as TuiProps)).rejects.toThrow(
			"render failed",
		);

		expect(rendererMock.destroy).toHaveBeenCalledTimes(1);
	});

	it("defers explicit shutdown until the current input dispatch unwinds", async () => {
		rendererMock.destroy.mockImplementationOnce(() => {
			for (const handler of destroyHandlers) {
				handler();
			}
		});

		const { renderOpenTui } = await import("./index");
		const tui = await renderOpenTui({} as TuiProps);

		tui.destroy();

		expect(rootMock.unmount).toHaveBeenCalledTimes(1);
		expect(rendererMock.destroy).not.toHaveBeenCalled();

		await Promise.resolve();
		await tui.waitUntilExit();

		expect(rendererMock.destroy).toHaveBeenCalledTimes(1);
		expect(rootMock.unmount).toHaveBeenCalledTimes(1);
	});

	it("restores real stdout/stderr synchronously on destroy(), before the renderer actually tears down", async () => {
		// Spy on the real process.stderr.write *before* the TUI installs its
		// stdio capture, so the spy stands in for "the real terminal" for the
		// rest of the test.
		rendererMock.destroy.mockImplementationOnce(() => {
			for (const handler of destroyHandlers) {
				handler();
			}
		});
		const stderrWriteSpy = vi
			.spyOn(process.stderr, "write")
			.mockImplementation(() => true);
		try {
			const { renderOpenTui } = await import("./index");
			const tui = await renderOpenTui({} as TuiProps);

			// While the TUI is active, writes are suppressed (this is the
			// behavior installTuiStdioCapture() is meant to provide).
			process.stderr.write("suppressed while TUI is active\n");
			expect(stderrWriteSpy).not.toHaveBeenCalled();

			tui.destroy();

			// Real stdio must already be restored synchronously here, i.e.
			// before renderer.destroy() (deferred via queueMicrotask) has
			// even run. Otherwise a crash message written immediately after
			// destroy() (e.g. by a top-level process error handler) would be
			// silently dropped instead of reaching the terminal.
			process.stderr.write("crash message\n");
			expect(stderrWriteSpy).toHaveBeenCalledWith("crash message\n");

			await Promise.resolve();
			await tui.waitUntilExit();
		} finally {
			stderrWriteSpy.mockRestore();
		}
	});
});
