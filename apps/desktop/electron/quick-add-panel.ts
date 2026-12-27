import { Effect } from "effect";
import { app, BrowserWindow, globalShortcut, Menu, screen } from "electron";

import { quickAddOpenedEvent, type ConfirmedSession } from "@tuxedo/contracts";

import type { DraftGuard } from "./draft-guard";
import { denyUntrustedNavigation, isolatedPreferences } from "./window-security";

const shortcut = "Control+Alt+N";
// Taller than the visible card, so its suggestions have room to open below the field.
const size = { width: 640, height: 420 };

export type QuickAddPanel = {
	readonly window: BrowserWindow;
	readonly open: () => Promise<void>;
	readonly hide: () => void;
};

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
	/** Without an open Todo file there is nothing to add to, so the main window takes over. */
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
			if (confirmed.session.status !== "ready") return options.openMainWindow();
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
		const toggle = () => {
			if (options.quitting()) return;
			if (window.isVisible()) return hide();
			void open().catch((error) => console.error("Quick add panel failed to open", error));
		};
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
		return { window, open, hide } satisfies QuickAddPanel;
	});
