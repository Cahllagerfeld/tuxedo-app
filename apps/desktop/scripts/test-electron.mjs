import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import electronPath from "electron";
import { _electron as electron } from "playwright";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const visible = process.argv.includes("--visible");
const directory = await realpath(await mkdtemp(join(tmpdir(), "tuxedo-electron-")));
const environment = {
	...process.env,
	TUXEDO_USER_DATA: directory,
	TUXEDO_DOCUMENTS: directory,
	TUXEDO_TEST_HIDDEN: visible ? "0" : "1",
};
for (const name of [
	"ELECTRON_RUN_AS_NODE",
	"ELECTRON_DISABLE_WEB_SECURITY",
	"ELECTRON_IGNORE_CERTIFICATE_ERRORS",
	"NODE_OPTIONS",
	"NODE_PATH",
	"TUXEDO_RENDERER_ORIGIN",
])
	delete environment[name];
const launch = async () => {
	application = await electron.launch({
		timeout: 20000,
		executablePath: electronPath,
		args: [resolve("dist-electron/main.js")],
		cwd: directory,
		env: environment,
	});
	const page = await application.firstWindow();
	page.setDefaultTimeout(10000);
	return page;
};
const signalled = (wait, label) => {
	const deadline = AbortSignal.timeout(10000);
	return Promise.race([
		wait,
		new Promise((_, reject) =>
			deadline.addEventListener("abort", () => reject(Error(`Timed out waiting for ${label}`)))
		),
	]);
};
const exit = () => once(application.process(), "exit", { signal: AbortSignal.timeout(15000) });
// After a failure the isolated instance may hold a native prompt, so cleanup kills it instead of closing.
const stop = async () => {
	const child = application?.process();
	application = undefined;
	if (!child || child.exitCode !== null || child.signalCode !== null) return;
	const exited = once(child, "exit", { signal: AbortSignal.timeout(5000) });
	child.kill("SIGKILL");
	await exited;
};
const surface = [
	"appendTodoLine",
	"bulkDeleteTodos",
	"bulkSetTodoCompletion",
	"createWorkspace",
	"deleteTodo",
	"deleteView",
	"deleteWorkspace",
	"dismissQuickAdd",
	"editTodoLine",
	"editWorkspace",
	"locateTodoFile",
	"onQuickAddOpened",
	"onSystemResumed",
	"onTodoFileChanged",
	"quickAddLine",
	"readSavedViews",
	"readSession",
	"refreshSession",
	"reorderTodo",
	"reportDraftStatus",
	"saveView",
	"selectNewTodoFile",
	"selectTodoFile",
	"setTodoCompletion",
	"setWorkspaceShowDeferred",
	"setWorkspaceSortOrder",
	"suggestTodoFile",
	"switchWorkspace",
	"undoTodo",
];
const workspaceId = "5f0c8d2e-3b7a-4c1e-9d24-6a8f1b2c3d4e";
const todoPath = join(directory, "todo.txt");
const cataloguePath = join(directory, "workspaces.json");
const viewsPath = join(directory, "saved-views.json");
const initial =
	"\uFEFF(A) Call Mom +Family @phone board:todo\r\nPlan sprint +Launch board:doing\nx 2026-07-10 Finished\n";
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const catalogue = json({
	version: 1,
	active_workspace_id: workspaceId,
	workspaces: [
		{
			id: workspaceId,
			name: "Personal",
			color: "green",
			todo_path: todoPath,
			created_at: "2026-01-01T00:00:00Z",
		},
	],
});
const views = json({
	version: 1,
	views: [
		{
			id: "0b8f2c1e-7d4a-4e9b-8c3f-2a1d5e6f7a8b",
			workspace_id: workspaceId,
			name: "Calls",
			filters: {
				status: "open",
				search: "Call",
				project: null,
				context: null,
				priority: null,
				due: null,
			},
		},
	],
});
let application;
try {
	await Promise.all([
		writeFile(todoPath, initial),
		writeFile(cataloguePath, catalogue),
		writeFile(viewsPath, views),
	]);
	let page = await launch();
	const row = (name) => page.getByRole("checkbox", { name, exact: true });
	const undo = (name = "Undo") => page.getByRole("button", { name, exact: true });
	const focused = (label) =>
		page.waitForFunction((label) => document.activeElement?.ariaLabel === label, label);
	let quickAdd = page.getByRole("textbox", { name: "Add a Todo item", exact: true });

	await row("Call Mom").waitFor();
	assert.equal(await readFile(todoPath, "utf8"), initial);
	assert.equal(await readFile(cataloguePath, "utf8"), catalogue);
	assert.equal(await readFile(viewsPath, "utf8"), views);
	await page.getByRole("button", { name: "Calls", exact: true }).click();
	await row("Plan sprint").waitFor({ state: "detached" });
	await page.getByRole("button", { name: "Clear search", exact: true }).click();
	await row("Plan sprint").waitFor();
	console.log("Version-1 catalogue, saved view and Todo file restored without rewriting them.");

	// The hidden Quick add panel is a window too, in no fixed order.
	await application.evaluate(({ BrowserWindow }) => {
		globalThis.listWindow = () =>
			BrowserWindow.getAllWindows().find((window) =>
				window.webContents.getURL().endsWith("//app/")
			);
	});
	const preferences = await application.evaluate(() =>
		globalThis.listWindow().webContents.getLastWebPreferences()
	);
	assert.equal(preferences.sandbox, true);
	assert.equal(preferences.contextIsolation, true);
	assert.equal(preferences.nodeIntegration, false);
	assert.deepEqual(await page.evaluate(() => [typeof window.require, typeof window.process]), [
		"undefined",
		"undefined",
	]);
	assert.deepEqual(await page.evaluate(() => Object.keys(window.desktop).toSorted()), surface);
	await assert.rejects(page.evaluate(() => window.desktop.readSession({ path: "/etc/passwd" })));
	const untrusted = await application.evaluate(async ({ BrowserWindow, app }) => {
		const window = new BrowserWindow({
			show: false,
			webPreferences: {
				preload: `${app.getAppPath()}/preload.cjs`,
				sandbox: true,
				contextIsolation: true,
				nodeIntegration: false,
			},
		});
		try {
			await window.loadURL("about:blank");
			return await window.webContents.executeJavaScript(
				`window.desktop.readSession({}).then(() => "accepted", (error) => error.message)`
			);
		} finally {
			window.destroy();
		}
	});
	assert.match(untrusted, /Untrusted desktop sender/);
	await application.evaluate(({ ipcMain }) => {
		globalThis.selectTodoFile = ipcMain._invokeHandlers.get("tuxedo:select-todo-file");
		ipcMain.removeHandler("tuxedo:select-todo-file");
		ipcMain.handle("tuxedo:select-todo-file", () => ({ path: "/tmp/unexpected" }));
	});
	try {
		await assert.rejects(page.evaluate(() => window.desktop.selectTodoFile({})));
	} finally {
		await application.evaluate(({ ipcMain }) => {
			ipcMain.removeHandler("tuxedo:select-todo-file");
			ipcMain.handle("tuxedo:select-todo-file", globalThis.selectTodoFile);
		});
	}
	const signal = {
		scope: "9426bd98-a6dd-48eb-b1ab-037d82983ae1",
		revision: 0,
		workspaceId: "550e8400-e29b-41d4-a716-446655440000",
		todoPath: "/tmp/validation.todo",
	};
	await page.evaluate(() => {
		window.received = { changes: [] };
		window.received.done = Promise.all([
			new Promise((resolve) => {
				const stop = window.desktop.onTodoFileChanged((event) => {
					window.received.changes.push(event);
					if (event.todoPath !== "/tmp/validation.todo") return;
					stop();
					resolve();
				});
			}),
			new Promise((resolve) => {
				const stop = window.desktop.onSystemResumed(() => {
					stop();
					resolve();
				});
			}),
		]);
	});
	await application.evaluate(({ powerMonitor }, valid) => {
		const contents = globalThis.listWindow().webContents;
		for (const invalid of [null, { ...valid, revision: -1 }, { ...valid, unexpected: true }])
			contents.send("tuxedo:todo-file-changed", invalid);
		contents.send("tuxedo:todo-file-changed", valid);
		powerMonitor.emit("resume");
	}, signal);
	assert.deepEqual(
		await signalled(
			page.evaluate(async () => {
				await window.received.done;
				return window.received.changes;
			}),
			"preload signals"
		),
		[signal]
	);
	console.log(
		"Sandboxed preload exposes only current operations, rejects untrusted senders and malformed data, and forwards signals."
	);

	const suggestions = page.getByRole("listbox");
	const suggestion = (name) => suggestions.getByRole("option", { name, exact: true });
	const accepted = async (field, value, offset = value.length) => {
		await suggestions.waitFor({ state: "detached" });
		const expected = [value, offset, offset];
		await page
			.waitForFunction(
				([field, [value, start, end]]) =>
					field.value === value && field.selectionStart === start && field.selectionEnd === end,
				[await field.elementHandle(), expected],
				{ timeout: 2000 }
			)
			.catch(() => {});
		const state = (field) => [field.value, field.selectionStart, field.selectionEnd];
		assert.deepEqual(await field.evaluate(state), expected);
	};

	await page.keyboard.press("ControlOrMeta+n");
	await focused("Add a Todo item");
	await quickAdd.fill("(B) Call Sam ");
	await quickAdd.pressSequentially("+la");
	await suggestion("+Launch").waitFor();
	await quickAdd.press("Tab");
	await focused("Add a Todo item");
	await accepted(quickAdd, "(B) Call Sam +Launch");
	await quickAdd.pressSequentially(" @");
	await suggestion("@phone").click();
	await focused("Add a Todo item");
	await accepted(quickAdd, "(B) Call Sam +Launch @phone");
	await page.keyboard.insertText(" due:2027-01-18 ");
	await quickAdd.pressSequentially("+Lau");
	await suggestion("+Launch").waitFor();
	await page
		.getByRole("button", { name: "Add", exact: true })
		.and(page.locator(":enabled"))
		.waitFor();
	await quickAdd.press("Enter");
	await row("Call Sam").waitFor();
	assert.equal(await quickAdd.inputValue(), "");
	const added = await readFile(todoPath, "utf8");
	assert(added.startsWith(initial));
	assert.match(
		added.slice(initial.length),
		/^\(B\) \d{4}-\d{2}-\d{2} Call Sam \+Launch @phone due:2027-01-18 \+Lau\r\n$/,
		"Enter saves the typed text"
	);
	await undo("Undo creation").click();
	await undo().waitFor();
	assert.equal(await readFile(todoPath, "utf8"), initial);

	await quickAdd.fill("Draft ");
	await quickAdd.pressSequentially("+Fam");
	await suggestion("+Family").waitFor();
	await quickAdd.press("Escape");
	await suggestions.waitFor({ state: "detached" });
	assert.equal(await quickAdd.inputValue(), "Draft +Fam", "The first Escape only dismisses");
	await quickAdd.press("Escape");
	await page
		.getByRole("button", { name: "Discard draft", exact: true })
		.waitFor({ state: "detached" });
	assert.equal(await quickAdd.inputValue(), "");

	await row("Call Mom").focus();
	await page.keyboard.press("Enter");
	await focused("Edit line 1");
	const editor = page.getByRole("textbox", { name: "Edit line 1", exact: true });
	const original = "(A) Call Mom +Family @phone board:todo";
	assert.equal(await editor.inputValue(), original);
	const middle = original.indexOf(" board:todo");
	await editor.evaluate((field, offset) => field.setSelectionRange(offset, offset), middle);
	await editor.pressSequentially(" +La");
	await suggestion("+Launch").waitFor();
	await editor.press("Tab");
	const completed = original.replace(" board:todo", " +Launch board:todo");
	await accepted(editor, completed, completed.indexOf(" board:todo"));
	await editor.pressSequentially(" +");
	await suggestion("+Family").waitFor();
	const offered = await suggestions.getByRole("option").allTextContents();
	await editor.press("ArrowDown");
	await editor.press("Enter");
	const navigated = completed.replace(" board:todo", ` ${offered[1].trim()} board:todo`);
	await accepted(editor, navigated, navigated.indexOf(" board:todo"));
	await editor.press("Enter");
	await editor.waitFor({ state: "detached" });
	const edited = initial.replace(original, navigated);
	assert.equal(await readFile(todoPath, "utf8"), edited);

	// A click on its text focuses the row itself, which answers the same keys as its checkbox.
	await page.locator("[data-virtual-list-item]").getByText("Plan sprint").click();
	await page.keyboard.press("Space");
	await undo("Undo completion").waitFor();
	assert.equal(
		(await readFile(todoPath, "utf8")).replace(/\nx \d{4}-\d{2}-\d{2} /, "\n"),
		edited,
		"Completion changes only its own line and keeps board metadata"
	);
	await page.keyboard.press("ControlOrMeta+z");
	await undo().waitFor();
	assert.equal(await readFile(todoPath, "utf8"), edited);
	console.log(
		"Quick add and inline edit with Project and Context autocomplete, Space completion and Undo kept every other byte."
	);

	const localDate = (offset) => {
		const date = new Date();
		date.setDate(date.getDate() + offset);
		return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
			.map((part) => String(part).padStart(2, "0"))
			.join("-");
	};
	const schedule = async (key, title, settle = "Enter") => {
		await page.keyboard.press(key);
		const picker = page.getByRole("dialog", { name: title, exact: true });
		await picker.waitFor();
		await page.keyboard.press(settle);
		await picker.waitFor({ state: "detached" });
	};
	const focusedRow = () =>
		page.evaluate(() => document.activeElement?.closest("[data-virtual-list-item]")?.dataset.raw);
	// One click on the description opens Details and focuses the row; the keyboard does the rest.
	await page
		.locator("[data-virtual-list-item]")
		.filter({ has: row("Plan sprint") })
		.getByText("Plan sprint")
		.click();
	await schedule("d", "Set due date", "Escape");
	assert.equal(await readFile(todoPath, "utf8"), edited);
	await schedule("d", "Set due date");
	await undo("Undo edit").waitFor();
	const dated = edited.replace("board:doing", `board:doing due:${localDate(0)}`);
	assert.equal(await readFile(todoPath, "utf8"), dated);
	assert.match((await focusedRow()) ?? "", /Plan sprint/, "Focus stays on the rewritten row");
	// The calendar picks the 15th of next month; its row appears once the write is confirmed.
	const now = new Date();
	const next = new Date(now.getFullYear(), now.getMonth() + 1, 15);
	const picked = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-15`;
	await page.keyboard.press("d");
	const picker = page.getByRole("dialog", { name: "Set due date", exact: true });
	const calendar = page.getByRole("dialog", { name: "Due date", exact: true });
	const dateButton = picker.getByRole("button", {
		name: new RegExp(`^Due date: .*${localDate(0)}$`),
	});
	// Escape closes only the calendar popup, and the displayed date opens it again.
	await dateButton.click();
	await page.keyboard.press("Escape");
	await calendar.waitFor({ state: "detached" });
	await picker.waitFor();
	await dateButton.click();
	await calendar.getByRole("button", { name: "Next month", exact: true }).click();
	await calendar
		.getByRole("grid")
		.locator("button:not([data-outside-month])")
		.filter({ hasText: /^15$/ })
		.click();
	await picker.waitFor({ state: "detached" });
	await page.locator(`[data-virtual-list-item][data-raw$="due:${picked}"]`).waitFor();
	const rescheduled = dated.replace(`due:${localDate(0)}`, `due:${picked}`);
	assert.equal(await readFile(todoPath, "utf8"), rescheduled, "The calendar writes the local date");
	await schedule("s", "Defer until");
	await row("Plan sprint").waitFor({ state: "detached" });
	assert.equal(
		await readFile(todoPath, "utf8"),
		rescheduled.replace(/due:\S+/, (due) => `${due} t:${localDate(1)}`),
		"Deferring keeps the Due date"
	);
	// The deferred row was the last one, so focus moves up once the picker has closed.
	await page.waitForFunction(() => document.activeElement?.type === "checkbox");
	assert.match((await focusedRow()) ?? "", /Call Mom/, "Focus moves to the row above");
	console.log(
		"D then Enter set today's Due date, the calendar set a date next month and S then Enter deferred until tomorrow."
	);

	const external = "(B) External insertion +Observed @desk\r\nPlan sprint +Launch board:doing\n";
	await writeFile(todoPath, external);
	await row("External insertion").waitFor();
	await row("Call Mom").waitFor({ state: "detached" });
	assert.equal(await readFile(todoPath, "utf8"), external);
	console.log("Todo-file observation refreshed the List without writing.");

	// The Dock menu runs the same action as the system-wide shortcut, which hidden tests leave alone.
	const openPanel = () => application.evaluate(({ app }) => app.dock.getMenu().items[0].click());
	const panel = application.windows().find((window) => window.url().endsWith("/quick-add.html"));
	panel.setDefaultTimeout(10000);
	const panelField = panel.getByRole("textbox", { name: "Add a Todo item", exact: true });
	await assert.rejects(
		panel.evaluate(() => window.desktop.readSession({})),
		/Untrusted/
	);
	await assert.rejects(
		page.evaluate(
			(workspaceId) => window.desktop.quickAddLine({ workspaceId, raw: "Wrong window" }),
			workspaceId
		),
		/Untrusted/
	);
	await openPanel();
	await panel.getByText("Adds to Personal", { exact: true }).waitFor();
	await panelField.pressSequentially("From anywhere +Obs");
	await panel.getByRole("option", { name: "+Observed", exact: true }).waitFor();
	await panelField.press("Tab");
	await panelField.press("Enter");
	await row("From anywhere").waitFor();
	await panel.waitForFunction(() => document.querySelector("textarea").value === "");
	assert.match(
		(await readFile(todoPath, "utf8")).slice(external.length),
		/^\d{4}-\d{2}-\d{2} From anywhere \+Observed\r\n$/
	);
	await undo("Undo creation").click();
	await row("From anywhere").waitFor({ state: "detached" });
	assert.equal(await readFile(todoPath, "utf8"), external);

	// The panel still adds, and the Dock still reopens the List, after its window closes.
	await application.evaluate(() => {
		const main = globalThis.listWindow();
		const closed = new Promise((resolve) => main.once("closed", resolve));
		main.close();
		return closed;
	});
	await writeFile(todoPath, `${external}Changed while closed +Unseen\n`);
	await openPanel();
	await panelField.pressSequentially("Without a window +Uns");
	await panel.getByRole("option", { name: "+Unseen", exact: true }).waitFor();
	await panelField.press("Tab");
	await panelField.press("Enter");
	await panel.waitForFunction(() => document.querySelector("textarea").value === "");
	const reopened = application.waitForEvent("window");
	await application.evaluate(({ app }) => void app.emit("activate"));
	page = await reopened;
	page.setDefaultTimeout(10000);
	quickAdd = page.getByRole("textbox", { name: "Add a Todo item", exact: true });
	await row("Without a window").waitFor();
	await writeFile(todoPath, external);
	await row("Without a window").waitFor({ state: "detached" });
	console.log("The Quick add panel added items with and without the main window open.");

	// Quit reads the last reported status, so wait for the report instead of racing it.
	const fillDraft = async (field, text) => {
		await application.evaluate(({ ipcMain }) => {
			globalThis.draftDirty = new Promise((resolve) => {
				const listener = (_event, status) => {
					if (status !== "dirty") return;
					ipcMain.removeListener("tuxedo:draft-status", listener);
					resolve();
				};
				ipcMain.on("tuxedo:draft-status", listener);
			});
		});
		await field.fill(text);
		await signalled(
			application.evaluate(() => globalThis.draftDirty),
			"dirty draft status"
		);
	};
	await fillDraft(quickAdd, "Unsaved draft");
	const quitAnswering = (response) =>
		application.evaluate(({ app, dialog }, response) => {
			globalThis.quitPrompt = new Promise((resolve) => {
				// The panel has no window for the dialog to attach to.
				dialog.showMessageBox = async (...args) => {
					resolve(args.at(-1).message);
					return { response };
				};
			});
			app.quit();
		}, response);
	await quitAnswering(1);
	assert.equal(
		await signalled(
			application.evaluate(() => globalThis.quitPrompt),
			"quit prompt"
		),
		"Discard unsaved Todo text?"
	);
	assert.equal(await quickAdd.inputValue(), "Unsaved draft");
	await quickAdd.press("Escape");
	await fillDraft(panelField, "Unsaved in the panel");
	await quitAnswering(1);
	assert.equal(
		await signalled(
			application.evaluate(() => globalThis.quitPrompt),
			"panel quit prompt"
		),
		"Discard unsaved Todo text?"
	);
	assert.equal(await panelField.inputValue(), "Unsaved in the panel");
	const exited = exit();
	await quitAnswering(0);
	assert.equal((await exited)[0], 0, "Normal quit must complete cleanup and exit successfully");
	application = undefined;
	assert.equal(await readFile(todoPath, "utf8"), external);
	console.log("Quit kept an unsaved draft until discarded, then drained and exited.");

	const movedPath = join(directory, "moved.txt");
	await rename(todoPath, movedPath);
	page = await launch();
	await page.getByRole("heading", { name: "Can’t open Personal", exact: true }).waitFor();
	await application.evaluate(({ dialog }, path) => {
		dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
	}, movedPath);
	await page.getByRole("button", { name: "Locate file…", exact: true }).click();
	await row("External insertion").waitFor();
	assert.equal(await readFile(movedPath, "utf8"), external);
	console.log("Locating a moved Todo file reopened its Workspace without writing the file.");
	await stop();

	page = await launch();
	await row("External insertion").waitFor();
	// Move the top row further down than the List renders ahead; the rows above it must still render.
	await writeFile(movedPath, `One\nTwo\nThree\nFour\n${external}`);
	// Another program moves the focused item beyond the rendered rows; Space must still complete it.
	await row("One").focus();
	const others = Array.from({ length: 60 }, (_, index) => `Other ${index}\n`).join("");
	await writeFile(movedPath, `${others}One\n`);
	await page.getByText("61 items", { exact: true }).waitFor();
	await page.waitForFunction(() => document.activeElement?.type === "checkbox");
	await page.keyboard.press("Space");
	await undo("Undo completion").waitFor();
	const moved = await readFile(movedPath, "utf8");
	assert(moved.startsWith(others), "Space must not complete the item now on the old line");
	assert.match(moved.slice(others.length), /^x \S+ One\n$/);
	console.log("External inserts rendered every row, and focus followed an item moved externally.");
	await application.evaluate(({ dialog }) => {
		globalThis.dialogEntered = new Promise((resolve) => {
			dialog.showOpenDialog = () => {
				resolve();
				return new Promise(() => {});
			};
		});
	});
	await page.evaluate(() => void window.desktop.selectTodoFile({}).catch(() => {}));
	await signalled(
		application.evaluate(() => globalThis.dialogEntered),
		"open dialog"
	);
	let shutdownDiagnostic = "";
	application.process().stderr.setEncoding("utf8");
	application.process().stderr.on("data", (chunk) => (shutdownDiagnostic += chunk));
	const forcedExit = exit();
	await application.evaluate(({ app }) => {
		app.quit();
		app.quit();
	});
	assert.equal((await forcedExit)[0], 1, "A stuck dialog must reach the bounded quit fallback");
	assert.match(shutdownDiagnostic, /Application shutdown deadline exceeded/);
	assert.match(shutdownDiagnostic, /selectTodoFile/);
	application = undefined;
	console.log("A stuck native dialog reached the bounded quit fallback with diagnostics.");

	const failed = spawn(electronPath, [resolve("dist-electron/main.js")], {
		env: { ...environment, TUXEDO_RENDERER_ORIGIN: "http://127.0.0.1:1" },
		stdio: ["ignore", "ignore", "pipe"],
	});
	let diagnostic = "";
	failed.stderr.setEncoding("utf8");
	failed.stderr.on("data", (chunk) => (diagnostic += chunk));
	try {
		const [code] = await once(failed, "exit", { signal: AbortSignal.timeout(15000) });
		assert.equal(code, 1, diagnostic);
		assert.match(diagnostic, /Desktop startup failed/);
		assert.doesNotMatch(diagnostic, /shutdown deadline exceeded/);
	} finally {
		if (failed.exitCode === null && failed.signalCode === null) failed.kill();
	}
	console.log("Renderer startup failure cleaned up and exited with a diagnostic.");
} finally {
	try {
		await stop();
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}
