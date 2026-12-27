import * as Schema from "effect/Schema";

import { effectValidator } from "./effect-validation";
import {
	deleteViewRequestSchema,
	saveViewRequestSchema,
	savedViewsOutcomeSchema,
} from "./saved-views";
import {
	appendTodoLineRequestSchema,
	bulkDeleteTodosRequestSchema,
	bulkSetTodoCompletionRequestSchema,
	quickAddLineRequestSchema,
	reorderTodoRequestSchema,
	setTodoCompletionRequestSchema,
	todoLineEditRequestSchema,
	todoMutationRequestSchema,
	todoOutcomeSchema,
	undoTodoRequestSchema,
} from "./todo-operations";
import {
	confirmedSessionSchema,
	createWorkspaceRequestSchema,
	deleteWorkspaceRequestSchema,
	editWorkspaceRequestSchema,
	locateTodoFileRequestSchema,
	sessionOutcomeSchema,
	sessionTarget,
	setWorkspaceShowDeferredRequestSchema,
	setWorkspaceSortOrderRequestSchema,
	switchWorkspaceRequestSchema,
	TodoPath,
	UUID,
	type ConfirmedSession,
} from "./workspace";

export {
	catalogueSchema,
	createWorkspaceRequestSchema,
	deleteWorkspaceRequestSchema,
	setWorkspaceShowDeferredRequestSchema,
	setWorkspaceSortOrderRequestSchema,
	switchWorkspaceRequestSchema,
	EditWorkspaceRequest,
	editWorkspaceRequestSchema,
	locateTodoFileRequestSchema,
} from "./workspace";
export type { Catalogue, ConfirmedSession, TodoSortOrder, UndoLabel } from "./workspace";
export {
	appendTodoLineRequestSchema,
	bulkDeleteTodosRequestSchema,
	bulkSetTodoCompletionRequestSchema,
	editTodoLineRequestSchema,
	quickAddLineRequestSchema,
	reorderTodoRequestSchema,
	scheduleTodoLineRequestSchema,
	setTodoCompletionRequestSchema,
	todoLineEditRequestSchema,
	todoMutationRequestSchema,
	undoTodoRequestSchema,
} from "./todo-operations";
export type { ConfirmedTodo } from "./todo-operations";
export {
	deleteViewRequestSchema,
	SavedViewDue,
	SavedViewFilters,
	SavedViewStatus,
	saveViewRequestSchema,
	savedViewsFileSchema,
} from "./saved-views";
export type { SavedView, SavedViewFilterValues } from "./saved-views";
export { todoDateSchema, todoRepeatRuleSchema } from "./todo";
export type { TodoFile } from "./todo";
export const emptyRequestSchema = effectValidator(Schema.Record(Schema.String, Schema.Never));
/** Authorizes creating exactly this Todo file. */
const NewTodoFile = Schema.Struct({ todoPath: TodoPath, creationToken: UUID });
export const desktopContract = {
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
	reorderTodo: {
		channel: "tuxedo:reorder-todo",
		request: reorderTodoRequestSchema,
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
	appendTodoLine: {
		channel: "tuxedo:append-todo-line",
		request: appendTodoLineRequestSchema,
		response: todoOutcomeSchema,
	},
	quickAddLine: {
		channel: "tuxedo:quick-add-line",
		request: quickAddLineRequestSchema,
		response: todoOutcomeSchema,
	},
	editTodoLine: {
		channel: "tuxedo:edit-todo-line",
		request: todoLineEditRequestSchema,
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
		response: effectValidator(Schema.NullOr(NewTodoFile)),
	},
	// Where the first Todo item is saved unless the user chooses another location.
	suggestTodoFile: {
		channel: "tuxedo:suggest-todo-file",
		request: emptyRequestSchema,
		response: effectValidator(
			Schema.NullOr(Schema.Struct({ ...NewTodoFile.fields, existing: Schema.NullOr(TodoPath) }))
		),
	},
	editWorkspace: {
		channel: "tuxedo:edit-workspace",
		request: editWorkspaceRequestSchema,
		response: sessionOutcomeSchema,
	},
	locateTodoFile: {
		channel: "tuxedo:locate-todo-file",
		request: locateTodoFileRequestSchema,
		response: sessionOutcomeSchema,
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
			...sessionTarget,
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
/** Main opened the Quick add panel for the Active workspace of this ready session. */
export const quickAddOpenedEvent = {
	channel: "tuxedo:quick-add-opened",
	payload: confirmedSessionSchema,
} as const;
export const quickAddDismissal = {
	channel: "tuxedo:quick-add-dismissed",
	payload: effectValidator(Schema.Null),
} as const;
export type QuickAddPanelBridge = {
	onQuickAddOpened: (listener: (confirmed: ConfirmedSession) => void) => () => void;
	dismissQuickAdd: () => void;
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
		readSession: (request) => call("readSession", request),
		refreshSession: (request) => call("refreshSession", request),
		setWorkspaceShowDeferred: (request) => call("setWorkspaceShowDeferred", request),
		setWorkspaceSortOrder: (request) => call("setWorkspaceSortOrder", request),
		undoTodo: (request) => call("undoTodo", request),
		readSavedViews: (request) => call("readSavedViews", request),
		saveView: (request) => call("saveView", request),
		deleteView: (request) => call("deleteView", request),
		reorderTodo: (request) => call("reorderTodo", request),
		deleteWorkspace: (request) => call("deleteWorkspace", request),
		setTodoCompletion: (request) => call("setTodoCompletion", request),
		bulkSetTodoCompletion: (request) => call("bulkSetTodoCompletion", request),
		bulkDeleteTodos: (request) => call("bulkDeleteTodos", request),
		deleteTodo: (request) => call("deleteTodo", request),
		appendTodoLine: (request) => call("appendTodoLine", request),
		quickAddLine: (request) => call("quickAddLine", request),
		editTodoLine: (request) => call("editTodoLine", request),
		switchWorkspace: (request) => call("switchWorkspace", request),
		selectTodoFile: (request) => call("selectTodoFile", request),
		selectNewTodoFile: (request) => call("selectNewTodoFile", request),
		suggestTodoFile: (request) => call("suggestTodoFile", request),
		editWorkspace: (request) => call("editWorkspace", request),
		locateTodoFile: (request) => call("locateTodoFile", request),
		createWorkspace: (request) => call("createWorkspace", request),
	};
}
declare global {
	interface Window {
		desktop: DesktopAPI &
			TodoFileObservation &
			SystemResumeObservation &
			DraftStatusReporting &
			QuickAddPanelBridge;
	}
}
