import type { BrowserWindow, IpcMain } from "electron";

// Compiled by check:electron. These expected failures prove transport signatures
// cannot drift silently; an unused @ts-expect-error fails the check.
import type { DesktopAPI } from "@tuxedo/contracts";

import { registerDesktopOperation } from "./ipc";
declare const api: DesktopAPI;
declare const ipc: IpcMain;
declare const window: BrowserWindow;
const getWindow = () => window;
// @ts-expect-error No generic filesystem operation is exposed.
api.readFile("/etc/passwd");
// @ts-expect-error Catalogue requests cannot carry arbitrary filesystem paths.
api.readSession({ path: "/etc/passwd" });
registerDesktopOperation(
	ipc,
	getWindow,
	() => true,
	// @ts-expect-error Main cannot register an unknown operation/channel.
	"arbitraryChannel",
	api.readSession
);
registerDesktopOperation(
	ipc,
	getWindow,
	() => true,
	"readSession",
	// @ts-expect-error Main results must be serialized resource outcomes.
	async () => ({ revision: "invalid" })
);

// @ts-expect-error Creation requests require a palette color and a Todo-file reference.
api.createWorkspace({ name: "Work", color: "purple" });
registerDesktopOperation(
	ipc,
	getWindow,
	() => true,
	"createWorkspace",
	// @ts-expect-error Creation must return a serialized domain outcome, not a session.
	api.readSession
);
registerDesktopOperation(ipc, getWindow, () => true, "appendTodoLine", api.appendTodoLine);
// @ts-expect-error Appending requires the scoped Workspace identity, not a bare line.
api.appendTodoLine({ raw: "Buy milk" });
registerDesktopOperation(
	ipc,
	getWindow,
	() => true,
	"appendTodoLine",
	// @ts-expect-error Appending must return a serialized Todo mutation outcome.
	api.readSession
);

registerDesktopOperation(ipc, getWindow, () => true, "bulkDeleteTodos", api.bulkDeleteTodos);
// @ts-expect-error Batch deletion requires scoped expected-content targets, not bare positions.
api.bulkDeleteTodos({ lineNumbers: [1, 2] });

registerDesktopOperation(ipc, getWindow, () => true, "reorderTodo", api.reorderTodo);
// @ts-expect-error Reordering requires a scoped session and a list of positions.
api.reorderTodo({ lineNumbers: [2, 1] });

registerDesktopOperation(ipc, getWindow, () => true, "editTodoLine", api.editTodoLine);
// @ts-expect-error Editing needs the original physical line and raw content.
api.editTodoLine({ raw: "Updated" });

registerDesktopOperation(ipc, getWindow, () => true, "readSession", api.readSession);
// @ts-expect-error Session reads accept no filesystem path or destination.
api.readSession({ todoPath: "/etc/passwd" });
