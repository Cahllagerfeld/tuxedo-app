import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve, sep, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { Effect, Exit, Scope } from "effect";
import {
	app,
	BrowserWindow,
	dialog,
	ipcMain,
	nativeTheme,
	net,
	powerMonitor,
	protocol,
	session,
} from "electron";

import { WorkspaceSession } from "@tuxedo/backend";
import {
	draftStatusReport,
	quickAddDismissal,
	systemResumedEvent,
	todoFileChangeEvent,
	type DesktopOperation,
	type DesktopRequest,
	type DesktopResponse,
} from "@tuxedo/contracts";

import { createDraftGuard, guardWindow } from "./draft-guard";
import { registerDesktopOperation, registerReport } from "./ipc";
import { createTodoFileObservation } from "./observation";
import { quickAddPanel, type QuickAddPanel } from "./quick-add-panel";
import { createSessionRuntime, desktopSessionBackend } from "./session-runtime";
import { denyUntrustedNavigation, isolatedPreferences } from "./window-security";

const here = dirname(fileURLToPath(import.meta.url));
app.setName("Tuxedo Electron");
app.setPath(
	"userData",
	process.env.TUXEDO_USER_DATA ?? join(app.getPath("appData"), "Tuxedo Electron")
);
protocol.registerSchemesAsPrivileged([
	{ scheme: "tuxedo", privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);
const devOrigin = app.isPackaged ? undefined : process.env.TUXEDO_RENDERER_ORIGIN;
if (devOrigin && !/^http:\/\/127\.0\.0\.1:\d+$/.test(devOrigin))
	throw Error("Development requires a configured loopback origin");
const trusted = (url: string) => {
	try {
		const parsed = new URL(url);
		return devOrigin
			? parsed.origin === devOrigin
			: parsed.protocol === "tuxedo:" && parsed.host === "app";
	} catch {
		return false;
	}
};
const preload = join(here, "preload.cjs");
const listDirectories = () =>
	process.env.TUXEDO_DOCUMENTS
		? [process.env.TUXEDO_DOCUMENTS]
		: [app.getPath("documents"), app.getPath("home")];
const testHidden = process.env.TUXEDO_TEST_HIDDEN === "1";
let mainWindow: BrowserWindow | null = null;
let quickAdd: QuickAddPanel | null = null;

const observation = createTodoFileObservation();
const runtime = createSessionRuntime(
	join(app.getPath("userData"), "workspaces.json"),
	observation,
	(event) => {
		if (mainWindow && !mainWindow.isDestroyed() && trusted(mainWindow.webContents.getURL()))
			mainWindow.webContents.send(
				todoFileChangeEvent.channel,
				todoFileChangeEvent.payload.parse(event)
			);
	}
);
const backend = desktopSessionBackend(runtime);
const draftGuard = createDraftGuard();
const quickAddGuard = createDraftGuard();
let quitAllowed = false;
let quitting = false;
const draftsAllowQuit = () => (mainWindow === null || draftGuard.open) && quickAddGuard.open;
const confirmQuit = async () => {
	const main = mainWindow === null || (await draftGuard.confirm(mainWindow, "Quit"));
	if (main && (await quickAddGuard.confirm(null, "Quit"))) return true;
	// A later quit must ask about both drafts again.
	draftGuard.retract();
	quickAddGuard.retract();
	if (main) await quickAdd?.open();
	return false;
};
app.on("before-quit", (event) => {
	if (quitAllowed) return;
	event.preventDefault();
	if (quitting) return;
	if (!draftsAllowQuit()) {
		void confirmQuit().then(
			(confirmed) => {
				if (confirmed) app.quit();
			},
			(error) => console.error("Quit confirmation failed", error)
		);
		return;
	}
	quitting = true;
	// Shutdown destroys windows after draining, so text typed meanwhile would be lost silently.
	for (const window of BrowserWindow.getAllWindows()) {
		window.setEnabled(false);
		window.hide();
	}
	void backend.shutdown().then((result) => {
		if (result !== "complete") {
			app.exit(1);
			return;
		}
		quitAllowed = true;
		app.quit();
	});
});
const owned = (acquire: () => void, release: () => void) =>
	Effect.acquireRelease(Effect.sync(acquire), () => Effect.sync(release));
const startup = Effect.gen(function* () {
	yield* Effect.promise(() => app.whenReady());
	const windowsClosed = () => {
		if (process.platform !== "darwin" && !quitting) app.quit();
	};
	yield* owned(
		() => app.on("window-all-closed", windowsClosed),
		() => app.removeListener("window-all-closed", windowsClosed)
	);
	yield* owned(
		() =>
			protocol.handle("tuxedo", (request) => {
				const url = new URL(request.url);
				if (url.host !== "app" || request.method !== "GET")
					return new Response("Forbidden", { status: 403 });
				const root = resolve(here, "../build");
				let path: string;
				try {
					path = resolve(root, "." + decodeURIComponent(url.pathname));
				} catch {
					return new Response("Invalid path", { status: 400 });
				}
				if (path !== root && !path.startsWith(root + sep))
					return new Response("Forbidden", { status: 403 });
				if (url.pathname === "/" || !url.pathname.split("/").pop()?.includes("."))
					path = join(root, "index.html");
				return net.fetch(pathToFileURL(path).href);
			}),
		() => protocol.unhandle("tuxedo")
	);
	yield* owned(
		() => {
			session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) =>
				callback(false)
			);
			session.defaultSession.setPermissionCheckHandler(() => false);
		},
		() => {
			session.defaultSession.setPermissionRequestHandler(null);
			session.defaultSession.setPermissionCheckHandler(null);
		}
	);
	const scriptPolicy = yield* Effect.sync(() =>
		devOrigin
			? "'unsafe-inline'"
			: [
					...readFileSync(resolve(here, "../build/index.html"), "utf8").matchAll(
						/<script\b[^>]*>([\s\S]*?)<\/script>/g
					),
				]
					.filter((match) => match[1])
					.map((match) => `'sha256-${createHash("sha256").update(match[1]).digest("base64")}'`)
					.join(" ")
	);
	yield* owned(
		() =>
			session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
				const csp = `default-src 'self'; script-src 'self' ${scriptPolicy}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'${devOrigin ? ` ${devOrigin.replace("http:", "ws:")}` : ""}; object-src 'none'; frame-src 'none'; base-uri 'none'`;
				callback({
					responseHeaders: { ...details.responseHeaders, "Content-Security-Policy": [csp] },
				});
			}),
		() => session.defaultSession.webRequest.onHeadersReceived(null)
	);
	const applicationScope = yield* Effect.scope;
	const createWindow = Effect.gen(function* () {
		const windowScope = yield* Scope.fork(applicationScope);
		yield* Effect.gen(function* () {
			const backgroundColor = () => (nativeTheme.shouldUseDarkColors ? "#242424" : "#eeeeee");
			const window = yield* Effect.acquireRelease(
				Effect.sync(
					() =>
						new BrowserWindow({
							show: false,
							backgroundColor: backgroundColor(),
							width: 1200,
							height: 850,
							...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset" as const } : {}),
							webPreferences: isolatedPreferences(preload),
						})
				),
				(window) =>
					Effect.sync(() => {
						if (!window.isDestroyed()) window.destroy();
					})
			);
			mainWindow = window;
			guardWindow(window, draftGuard, () => quitting);
			const updateBackground = () => window.setBackgroundColor(backgroundColor());
			yield* owned(
				() => nativeTheme.on("updated", updateBackground),
				() => nativeTheme.removeListener("updated", updateBackground)
			);
			const resumed = () => {
				if (!window.isDestroyed() && trusted(window.webContents.getURL()))
					window.webContents.send(
						systemResumedEvent.channel,
						systemResumedEvent.payload.parse(null)
					);
			};
			yield* owned(
				() => powerMonitor.on("resume", resumed),
				() => powerMonitor.removeListener("resume", resumed)
			);
			window.once("ready-to-show", () => {
				if (quitting || testHidden) return;
				window.maximize();
				window.show();
			});
			const closed = () => {
				if (mainWindow === window) mainWindow = null;
				if (!quitting)
					void backend
						.run(
							"window closed",
							Scope.close(windowScope, Exit.void).pipe(
								Effect.andThen(WorkspaceSession.use((session) => session.stopObservation))
							)
						)
						.catch((error) => console.error("Window release failed", error));
				// The hidden Quick add panel would otherwise keep the app running without a window.
				if (process.platform !== "darwin" && !quitting) app.quit();
			};
			yield* owned(
				() => window.on("closed", closed),
				() => {
					window.removeListener("closed", closed);
					if (mainWindow === window) mainWindow = null;
				}
			);
			denyUntrustedNavigation(window, trusted);
			yield* WorkspaceSession.use((session) => session.refreshSession({}));
			yield* Effect.promise(() => window.loadURL(devOrigin ?? "tuxedo://app/"));
		}).pipe(Scope.provide(windowScope));
	});
	const getWindow = () => mainWindow;
	const getPanel = () => quickAdd?.window ?? null;
	const register = <K extends DesktopOperation>(
		operation: K,
		handler: (request: DesktopRequest<K>) => Promise<DesktopResponse<K>>,
		sender = getWindow
	) =>
		Effect.acquireRelease(
			Effect.sync(() => registerDesktopOperation(ipcMain, sender, trusted, operation, handler)),
			(release) => Effect.sync(release)
		);
	yield* Effect.acquireRelease(
		Effect.sync(() => [
			registerReport(ipcMain, getWindow, trusted, draftStatusReport, (next) =>
				draftGuard.report(next)
			),
			registerReport(ipcMain, getPanel, trusted, draftStatusReport, (next) =>
				quickAddGuard.report(next)
			),
			registerReport(ipcMain, getPanel, trusted, quickAddDismissal, () => quickAdd?.hide()),
		]),
		(releases) => Effect.sync(() => releases.forEach((release) => release()))
	);
	yield* register("readSession", backend.readSession);
	yield* register("refreshSession", backend.refreshSession);
	yield* register("setWorkspaceSortOrder", backend.setWorkspaceSortOrder);
	yield* register("setWorkspaceShowDeferred", backend.setWorkspaceShowDeferred);
	yield* register("undoTodo", backend.undoTodo);
	yield* register("readSavedViews", backend.readSavedViews);
	yield* register("saveView", backend.saveView);
	yield* register("deleteView", backend.deleteView);
	yield* register("setTodoCompletion", backend.setTodoCompletion);
	yield* register("bulkSetTodoCompletion", backend.bulkSetTodoCompletion);
	yield* register("bulkDeleteTodos", backend.bulkDeleteTodos);
	yield* register("deleteTodo", backend.deleteTodo);
	yield* register("reorderTodo", backend.reorderTodo);
	yield* register("appendTodoLine", backend.appendTodoLine);
	yield* register("editTodoLine", backend.editTodoLine);
	yield* register(
		"quickAddLine",
		async (request) => {
			const outcome = await backend.quickAddLine(request);
			if (outcome.status === "applied") quickAdd?.hide();
			// The user may have clicked away before the save failed, so show the kept text again.
			else if (!quickAdd?.window.isVisible()) await quickAdd?.open();
			return outcome;
		},
		getPanel
	);
	yield* register("switchWorkspace", backend.switchWorkspace);
	yield* register("createWorkspace", backend.createWorkspace);
	yield* register("deleteWorkspace", backend.deleteWorkspace);
	yield* register("editWorkspace", backend.editWorkspace);
	yield* register("locateTodoFile", backend.locateTodoFile);
	yield* register("suggestTodoFile", () =>
		backend.run(
			"suggestTodoFile",
			WorkspaceSession.use((session) => session.suggestTodoFile(listDirectories()))
		)
	);
	yield* register("selectNewTodoFile", () =>
		backend.run(
			"selectNewTodoFile",
			Effect.gen(function* () {
				if (!mainWindow) throw Error("No application window");
				const result = yield* Effect.tryPromise(() =>
					dialog.showSaveDialog(mainWindow!, {
						title: "Create a Todo file",
						defaultPath: "todo.txt",
						properties: ["createDirectory", "showOverwriteConfirmation"],
					})
				);
				if (result.canceled || !result.filePath) return null;
				return yield* WorkspaceSession.use((session) => session.prepareTodoFile(result.filePath));
			})
		)
	);

	yield* Effect.acquireRelease(
		Effect.sync(() =>
			registerDesktopOperation(ipcMain, getWindow, trusted, "selectTodoFile", () =>
				backend.run(
					"selectTodoFile",
					Effect.promise(async () => {
						if (!mainWindow) throw Error("No application window");
						const result = await dialog.showOpenDialog(mainWindow, {
							title: "Choose Todo file",
							properties: ["openFile"],
						});
						return result.canceled ? null : (result.filePaths[0] ?? null);
					})
				)
			)
		),
		(release) => Effect.sync(release)
	);
	const activate = () => {
		if (!quitting && mainWindow === null)
			void backend.run("activate", createWindow).catch(startupFailed);
	};
	yield* owned(
		() => app.on("activate", activate),
		() => app.removeListener("activate", activate)
	);
	yield* createWindow;
	quickAdd = yield* quickAddPanel({
		preload,
		url: devOrigin ? `${devOrigin}/quick-add.html` : "tuxedo://app/quick-add.html",
		trusted,
		hidden: testHidden,
		guard: quickAddGuard,
		quitting: () => quitting,
		readSession: () => backend.readSession({}),
		openMainWindow: () => {
			if (mainWindow === null) return activate();
			if (testHidden) return;
			if (mainWindow.isMinimized()) mainWindow.restore();
			mainWindow.show();
			app.focus({ steal: true });
		},
	});
});
function startupFailed(error: unknown) {
	console.error("Desktop startup failed", error);
	quitting = true;
	void backend.shutdown().then(() => app.exit(1));
}
void backend.run("startup", startup).catch(startupFailed);
