import { Effect } from "effect";
import { app, BrowserWindow, globalShortcut, ipcMain, Menu, screen } from "electron";

import {
	draftStatusReport,
	quickAddDismissal,
	quickAddOpenedEvent,
	type ConfirmedSession,
	type DesktopAPI,
} from "@tuxedo/contracts";

import type { DraftGuard } from "./draft-guard";
import { registerDesktopOperation, registerReport } from "./ipc";
import { denyUntrustedNavigation, isolatedPreferences } from "./window-security";

const shortcut = "Control+Alt+N";
// Taller than the visible card, so its suggestions have room to open below the field.
const size = { width: 640, height: 420 };

export type QuickAddPanel = { readonly open: () => Promise<void> };

/** One hidden window for the life of the app, so the panel opens at once and keeps unsaved text. */
export const quickAddPanel = (options: {
	readonly preload: string;
	readonly url: string;
	readonly trusted: (url: string) => boolean;
	/** Tests keep windows hidden and leave the system-wide shortcut alone. */
	readonly hidden: boolean;
	readonly guard: DraftGuard;
	readonly quitting: () => boolean;
	readonly readSession: () => Promise<ConfirmedSession>;
	readonly addLine: DesktopAPI["quickAddLine"];
	/** Without an open Todo file or unsaved text to show, the main window takes over. */
	readonly openMainWindow: () => void;
}) =>
	Effect.gen(function* () {
		const window = yield* Effect.acquireRelease(
			Effect.sync(
				() =>
					new BrowserWindow({
						...size,
						show: false,
						frame: false,
						transparent: true,
						hasShadow: false,
						resizable: false,
						minimizable: false,
						maximizable: false,
						fullscreenable: false,
						skipTaskbar: true,
						title: "Quick add",
						// A macOS panel takes the keyboard without activating Tuxedo, so hiding it
						// returns to the app the user came from.
						...(process.platform === "darwin" ? { type: "panel" } : {}),
						webPreferences: isolatedPreferences(options.preload),
					})
			),
			(window) =>
				Effect.sync(() => {
					if (!window.isDestroyed()) window.destroy();
				})
		);
		window.setAlwaysOnTop(true, "floating");
		window.setVisibleOnAllWorkspaces(true, {
			visibleOnFullScreen: true,
			skipTransformProcessType: true,
		});
		denyUntrustedNavigation(window, options.trusted);
		const hide = () => {
			if (!window.isDestroyed() && window.isVisible()) window.hide();
		};
		window.on("blur", hide);
		window.on("close", (event) => {
			if (options.quitting()) return;
			event.preventDefault();
			hide();
		});
		window.webContents.on("render-process-gone", () => {
			options.guard.reset();
			hide();
			if (!options.quitting()) window.webContents.reload();
		});
		const open = async () => {
			const confirmed = await options.readSession();
			if (options.quitting() || window.isDestroyed()) return;
			if (confirmed.session.status !== "ready" && options.guard.open)
				return options.openMainWindow();
			window.webContents.send(
				quickAddOpenedEvent.channel,
				quickAddOpenedEvent.payload.parse(confirmed)
			);
			if (options.hidden) return;
			const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
			window.setPosition(
				Math.round(workArea.x + (workArea.width - size.width) / 2),
				Math.round(workArea.y + workArea.height * 0.2)
			);
			window.show();
		};
		const openSafely = () =>
			open().catch((error) => console.error("Quick add panel failed to open", error));
		const toggle = () => {
			if (options.quitting()) return;
			if (window.isVisible()) return hide();
			void openSafely();
		};
		const { trusted } = options;
		const getWindow = () => window;
		yield* Effect.acquireRelease(
			Effect.sync(() => [
				registerReport(ipcMain, getWindow, trusted, draftStatusReport, (next) =>
					options.guard.report(next)
				),
				registerReport(ipcMain, getWindow, trusted, quickAddDismissal, hide),
				registerDesktopOperation(ipcMain, getWindow, trusted, "quickAddLine", async (request) => {
					const outcome = await options.addLine(request);
					if (outcome.status === "applied") hide();
					// The user may have clicked away before the save failed, so show the kept text again.
					else if (!window.isVisible()) await openSafely();
					return outcome;
				}),
			]),
			(releases) => Effect.sync(() => releases.forEach((release) => release()))
		);
		yield* Effect.promise(() => window.loadURL(options.url));
		app.dock?.setMenu(Menu.buildFromTemplate([{ label: "Quick Add…", click: toggle }]));
		if (!options.hidden)
			yield* Effect.acquireRelease(
				Effect.sync(() => {
					if (!globalShortcut.register(shortcut, toggle))
						console.error(`Quick add shortcut ${shortcut} is unavailable`);
				}),
				() => Effect.sync(() => globalShortcut.unregister(shortcut))
			);
		return { open: openSafely } satisfies QuickAddPanel;
	});
