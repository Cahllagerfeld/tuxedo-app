import type { BrowserWindow, WebPreferences } from "electron";

export const isolatedPreferences = (preload: string): WebPreferences => ({
	preload,
	sandbox: true,
	contextIsolation: true,
	nodeIntegration: false,
	webSecurity: true,
});

export function denyUntrustedNavigation(
	{ webContents }: BrowserWindow,
	trusted: (url: string) => boolean
) {
	webContents.setWindowOpenHandler(() => ({ action: "deny" }));
	webContents.on("will-navigate", (event, url) => {
		if (!trusted(url)) event.preventDefault();
	});
	webContents.on("will-redirect", (event, url) => {
		if (!trusted(url)) event.preventDefault();
	});
	webContents.on("will-frame-navigate", (event) => {
		if (!trusted(event.url)) event.preventDefault();
	});
	webContents.on("will-attach-webview", (event) => event.preventDefault());
}
