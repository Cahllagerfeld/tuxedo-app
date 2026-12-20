import * as Schema from "effect/Schema";
import { effectValidator } from "./effect-validation";
import { createTodoRequestSchema, TodoCreationRequest } from "./todo-creation";
import {
	confirmedSessionSchema,
	createWorkspaceRequestSchema,
	deleteWorkspaceRequestSchema,
	sessionOutcomeSchema,
	setWorkspaceShowDeferredRequestSchema,
	setWorkspaceSortOrderRequestSchema,
	switchWorkspaceRequestSchema,
	TodoPath,
	UUID,
	workspaceReadSchema,
} from "./workspace";
import {
	appendTodoLineRequestSchema,
	bulkDeleteTodosRequestSchema,
	bulkSetTodoCompletionRequestSchema,
	editTodoLineRequestSchema,
	editTodoRequestSchema,
	moveTodoOnBoardRequestSchema,
	reorderTodoRequestSchema,
	reorderTodosOnBoardRequestSchema,
	setTodoCompletionRequestSchema,
	todoMutationRequestSchema,
	todoOutcomeSchema,
	undoTodoRequestSchema,
} from "./todo-operations";
import {
	deleteViewRequestSchema,
	saveViewRequestSchema,
	savedViewsOutcomeSchema,
} from "./saved-views";

export {
	catalogueSchema,
	confirmedSessionSchema,
	createWorkspaceRequestSchema,
	deleteWorkspaceRequestSchema,
	sessionOutcomeSchema,
	sessionSchema,
	setWorkspaceShowDeferredRequestSchema,
	setWorkspaceSortOrderRequestSchema,
	switchWorkspaceRequestSchema,
	WorkspaceCreationRequest,
	workspaceReadSchema,
	workspaceSchema,
} from "./workspace";
export type {
	Catalogue,
	ConfirmedSession,
	TodoSortOrder,
	UndoLabel,
	WorkspaceRead,
} from "./workspace";
export {
	appendTodoLineRequestSchema,
	bulkDeleteTodosRequestSchema,
	bulkSetTodoCompletionRequestSchema,
	confirmedTodoSchema,
	editTodoLineRequestSchema,
	editTodoRequestSchema,
	moveTodoOnBoardRequestSchema,
	rawTodoLineSchema,
	reorderTodoRequestSchema,
	reorderTodosOnBoardRequestSchema,
	setTodoCompletionRequestSchema,
	todoMutationRequestSchema,
	todoOutcomeSchema,
	undoTodoRequestSchema,
} from "./todo-operations";
export type { ConfirmedTodo } from "./todo-operations";
export {
	deleteViewRequestSchema,
	SavedViewFilters,
	SavedViewName,
	SavedViewNameForm,
	saveViewRequestSchema,
	savedViewsFileSchema,
} from "./saved-views";
export type { SavedView, SavedViewFilterValues } from "./saved-views";
export { todoItemSchema, todoFileSchema } from "./todo";
export type { TodoFile } from "./todo";
export {
	createTodoRequestSchema,
	normalizeTodoDescription,
	todoTagSchema,
	todoDateSchema,
	todoMetadataSchema,
} from "./todo-creation";
export const emptyRequestSchema = effectValidator(Schema.Record(Schema.String, Schema.Never));
export const desktopContract = {
	readWorkspace: {
		channel: "tuxedo:read-workspace",
		request: switchWorkspaceRequestSchema,
		response: workspaceReadSchema,
	},
	readSession: {
		channel: "tuxedo:read-session",
		request: emptyRequestSchema,
		response: confirmedSessionSchema,
	},
	refreshSession: {
		channel: "tuxedo:refresh-session",
		request: emptyRequestSchema,
		response: confirmedSessionSchema,
	},
	setWorkspaceShowDeferred: {
		channel: "tuxedo:set-workspace-show-deferred",
		request: setWorkspaceShowDeferredRequestSchema,
		response: sessionOutcomeSchema,
	},
	setWorkspaceSortOrder: {
		channel: "tuxedo:set-workspace-sort-order",
		request: setWorkspaceSortOrderRequestSchema,
		response: sessionOutcomeSchema,
	},
	undoTodo: {
		channel: "tuxedo:undo-todo",
		request: undoTodoRequestSchema,
		response: todoOutcomeSchema,
	},
	readSavedViews: {
		channel: "tuxedo:read-saved-views",
		request: switchWorkspaceRequestSchema,
		response: savedViewsOutcomeSchema,
	},
	saveView: {
		channel: "tuxedo:save-view",
		request: saveViewRequestSchema,
		response: savedViewsOutcomeSchema,
	},
	deleteView: {
		channel: "tuxedo:delete-view",
		request: deleteViewRequestSchema,
		response: savedViewsOutcomeSchema,
	},
	writeClipboardText: {
		channel: "tuxedo:write-clipboard-text",
		request: effectValidator(Schema.Struct({ text: Schema.String })),
		response: effectValidator(Schema.Null),
	},
	editTodo: {
		channel: "tuxedo:edit-todo",
		request: editTodoRequestSchema,
		response: todoOutcomeSchema,
	},
	reorderTodo: {
		channel: "tuxedo:reorder-todo",
		request: reorderTodoRequestSchema,
		response: todoOutcomeSchema,
	},
	moveTodoOnBoard: {
		channel: "tuxedo:move-todo-on-board",
		request: moveTodoOnBoardRequestSchema,
		response: todoOutcomeSchema,
	},
	reorderTodosOnBoard: {
		channel: "tuxedo:reorder-todos-on-board",
		request: reorderTodosOnBoardRequestSchema,
		response: todoOutcomeSchema,
	},
	deleteWorkspace: {
		channel: "tuxedo:delete-workspace",
		request: deleteWorkspaceRequestSchema,
		response: sessionOutcomeSchema,
	},
	setTodoCompletion: {
		channel: "tuxedo:set-todo-completion",
		request: setTodoCompletionRequestSchema,
		response: todoOutcomeSchema,
	},
	bulkSetTodoCompletion: {
		channel: "tuxedo:bulk-set-todo-completion",
		request: bulkSetTodoCompletionRequestSchema,
		response: todoOutcomeSchema,
	},
	bulkDeleteTodos: {
		channel: "tuxedo:bulk-delete-todos",
		request: bulkDeleteTodosRequestSchema,
		response: todoOutcomeSchema,
	},
	deleteTodo: {
		channel: "tuxedo:delete-todo",
		request: todoMutationRequestSchema,
		response: todoOutcomeSchema,
	},
	createTodo: {
		channel: "tuxedo:create-todo",
		request: createTodoRequestSchema,
		response: todoOutcomeSchema,
	},
	appendTodoLine: {
		channel: "tuxedo:append-todo-line",
		request: appendTodoLineRequestSchema,
		response: todoOutcomeSchema,
	},
	editTodoLine: {
		channel: "tuxedo:edit-todo-line",
		request: editTodoLineRequestSchema,
		response: todoOutcomeSchema,
	},
	switchWorkspace: {
		channel: "tuxedo:switch-workspace",
		request: switchWorkspaceRequestSchema,
		response: sessionOutcomeSchema,
	},
	selectTodoFile: {
		channel: "tuxedo:select-todo-file",
		request: emptyRequestSchema,
		response: effectValidator(Schema.NullOr(Schema.NonEmptyString)),
	},
	selectNewTodoFile: {
		channel: "tuxedo:select-new-todo-file",
		request: emptyRequestSchema,
		response: effectValidator(
			Schema.NullOr(Schema.Struct({ todoPath: TodoPath, creationToken: UUID }))
		),
	},
	createWorkspace: {
		channel: "tuxedo:create-workspace",
		request: createWorkspaceRequestSchema,
		response: sessionOutcomeSchema,
	},
} as const;
export type DesktopOperation = keyof typeof desktopContract;
export type DesktopRequest<K extends DesktopOperation> = ReturnType<
	(typeof desktopContract)[K]["request"]["parse"]
>;
export type DesktopResponse<K extends DesktopOperation> = ReturnType<
	(typeof desktopContract)[K]["response"]["parse"]
>;
export type DesktopAPI = {
	[K in DesktopOperation]: (request: DesktopRequest<K>) => Promise<DesktopResponse<K>>;
};
export const todoFileChangeEvent = {
	channel: "tuxedo:todo-file-changed",
	payload: effectValidator(
		Schema.Struct({
			scope: TodoCreationRequest.fields.scope,
			revision: TodoCreationRequest.fields.revision,
			workspaceId: TodoCreationRequest.fields.workspaceId,
			todoPath: Schema.NonEmptyString,
		})
	),
} as const;
export type TodoFileChange = ReturnType<typeof todoFileChangeEvent.payload.parse>;
export type TodoFileObservation = {
	onTodoFileChanged: (listener: (event: TodoFileChange) => void) => () => void;
};
export const systemResumedEvent = {
	channel: "tuxedo:system-resumed",
	payload: effectValidator(Schema.Null),
} as const;
export type SystemResumeObservation = {
	onSystemResumed: (listener: () => void) => () => void;
};
export const draftStatusReport = {
	channel: "tuxedo:draft-status",
	payload: effectValidator(Schema.Literals(["clean", "dirty", "saving"])),
} as const;
export type DraftStatus = ReturnType<typeof draftStatusReport.payload.parse>;
export type DraftStatusReporting = {
	reportDraftStatus: (status: DraftStatus) => void;
};
export function createDesktopClient(
	invoke: (channel: string, request: unknown) => Promise<unknown>
): DesktopAPI {
	const call = async <K extends DesktopOperation>(
		operation: K,
		request: DesktopRequest<K>
	): Promise<DesktopResponse<K>> => {
		const contract = desktopContract[operation];
		return contract.response.parse(
			await invoke(contract.channel, contract.request.parse(request))
		) as DesktopResponse<K>;
	};
	return {
		readWorkspace: (request) => call("readWorkspace", request),
		readSession: (request) => call("readSession", request),
		refreshSession: (request) => call("refreshSession", request),
		setWorkspaceShowDeferred: (request) => call("setWorkspaceShowDeferred", request),
		setWorkspaceSortOrder: (request) => call("setWorkspaceSortOrder", request),
		undoTodo: (request) => call("undoTodo", request),
		readSavedViews: (request) => call("readSavedViews", request),
		saveView: (request) => call("saveView", request),
		deleteView: (request) => call("deleteView", request),
		writeClipboardText: (request) => call("writeClipboardText", request),
		editTodo: (request) => call("editTodo", request),
		reorderTodo: (request) => call("reorderTodo", request),
		moveTodoOnBoard: (request) => call("moveTodoOnBoard", request),
		reorderTodosOnBoard: (request) => call("reorderTodosOnBoard", request),
		deleteWorkspace: (request) => call("deleteWorkspace", request),
		setTodoCompletion: (request) => call("setTodoCompletion", request),
		bulkSetTodoCompletion: (request) => call("bulkSetTodoCompletion", request),
		bulkDeleteTodos: (request) => call("bulkDeleteTodos", request),
		deleteTodo: (request) => call("deleteTodo", request),
		createTodo: (request) => call("createTodo", request),
		appendTodoLine: (request) => call("appendTodoLine", request),
		editTodoLine: (request) => call("editTodoLine", request),
		switchWorkspace: (request) => call("switchWorkspace", request),
		selectTodoFile: (request) => call("selectTodoFile", request),
		selectNewTodoFile: (request) => call("selectNewTodoFile", request),
		createWorkspace: (request) => call("createWorkspace", request),
	};
}
declare global {
	interface Window {
		desktop: DesktopAPI & TodoFileObservation & SystemResumeObservation & DraftStatusReporting;
	}
}
