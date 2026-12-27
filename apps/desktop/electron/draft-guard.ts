import { dialog, type BrowserWindow, type MessageBoxOptions } from "electron";

import type { DraftStatus } from "@tuxedo/contracts";

// The renderer reports a failed or lost save as dirty within its 30-second reply deadline.
const savingDeadlineMs = 30_000;

export type DraftGuard = ReturnType<typeof createDraftGuard>;

export function createDraftGuard() {
	let status: DraftStatus = "clean";
	let discarded = false;
	let decision: Promise<boolean> | undefined;
	let wake: (() => void) | undefined;
	const settle = () => {
		if (status === "saving") return;
		wake?.();
		wake = undefined;
	};
	const saved = () =>
		new Promise<void>((resolve) => {
			if (status !== "saving") return resolve();
			const timer = setTimeout(resolve, savingDeadlineMs);
			wake = () => {
				clearTimeout(timer);
				resolve();
			};
		});
	return {
		report(next: DraftStatus) {
			status = next;
			settle();
		},
		reset() {
			status = "clean";
			discarded = false;
			settle();
		},
		/** Forgets an earlier Discard, because the quit it allowed did not go ahead. */
		retract() {
			discarded = false;
		},
		get open() {
			return status === "clean" || discarded;
		},
		get discarded() {
			return discarded;
		},
		/** A null window asks in an app dialog. `blocked` means the renderer refused an unload, so a stale clean report still prompts. */
		confirm(window: BrowserWindow | null, action: string, blocked = false): Promise<boolean> {
			return (decision ??= (async () => {
				const reportedClean = status === "clean";
				await saved();
				if (discarded || window?.isDestroyed()) return true;
				if (status === "clean" && !(blocked && reportedClean)) return true;
				const options: MessageBoxOptions = {
					type: "warning",
					message: "Discard unsaved Todo text?",
					detail: "Quick add or an inline edit has text that is not saved to the Todo file.",
					buttons: [`Discard and ${action}`, "Keep Editing"],
					defaultId: 1,
					cancelId: 1,
				};
				const { response } = await (window === null
					? dialog.showMessageBox(options)
					: dialog.showMessageBox(window, options));
				discarded = response === 0;
				return discarded;
			})()
				.catch((error: unknown) => {
					console.error("Draft confirmation failed", error);
					return false;
				})
				.finally(() => {
					decision = undefined;
				}));
		},
	};
}

export function guardWindow(window: BrowserWindow, guard: DraftGuard, quitting: () => boolean) {
	guard.reset();
	let closing = false;
	const resume = (action: string, proceed: () => void, blocked = false) =>
		void guard.confirm(window, action, blocked).then((confirmed) => {
			if (confirmed && !window.isDestroyed()) proceed();
		});
	window.on("close", (event) => {
		if (quitting() || guard.open) {
			closing = true;
			return;
		}
		event.preventDefault();
		resume("Close", () => window.close());
	});
	window.webContents.on("will-prevent-unload", (event) => {
		if (guard.discarded) return event.preventDefault();
		const wasClosing = closing;
		closing = false;
		if (wasClosing) resume("Close", () => window.close(), true);
		else resume("Reload", () => window.webContents.reload(), true);
	});
	window.webContents.on("did-navigate", () => guard.reset());
	window.webContents.on("render-process-gone", () => guard.reset());
}
