import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import { effectValidator } from "./effect-validation";
import {
	createTodoRequestSchema,
	TodoCreationRequest,
	todoCreationFields,
	todoCreationIssues,
	TodoDate,
	TodoPriority,
	TodoTag,
} from "./todo-creation";
import { TodoFileSchema, TodoItemSchema } from "./todo";
import { BoardDestination } from "./board";

const UUID = TodoCreationRequest.fields.scope;
const Revision = TodoCreationRequest.fields.revision;
const WorkspaceColor = Schema.Literals([
	"blue",
	"green",
	"amber",
	"red",
	"violet",
	"pink",
	"cyan",
	"orange",
]);
const TodoPath = Schema.String.check(
	Schema.makeFilter((value) =>
		value.trim().length > 0 ? undefined : "Choose the exact Todo file for this workspace."
	)
);
const WorkspaceName = Schema.String.pipe(
	Schema.decodeTo(
		Schema.String.check(
			Schema.makeFilter((value) => (value.length > 0 ? undefined : "Enter a workspace name."))
		),
		{ decode: SchemaGetter.trim(), encode: SchemaGetter.passthrough() }
	)
);
const CreatedAt = Schema.String.check(
	Schema.makeFilter((value) =>
		/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/u.test(
			value
		) && Schema.is(TodoDate)(value.slice(0, 10))
			? undefined
			: "Use an ISO datetime with a timezone."
	)
);
const TodoSortOrder = Schema.Literals(["file", "due"]);
export type TodoSortOrder = typeof TodoSortOrder.Type;
const WorkspaceSchema = Schema.Struct({
	id: UUID,
	name: Schema.NonEmptyString.check(Schema.isTrimmed()),
	color: WorkspaceColor,
	todo_path: TodoPath,
	created_at: CreatedAt,
	sort_order: Schema.optional(TodoSortOrder),
	show_deferred: Schema.optional(Schema.Boolean),
});
const CatalogueSchema = Schema.Struct({
	version: Schema.Literal(1),
	active_workspace_id: Schema.NullOr(UUID),
	workspaces: Schema.mutable(Schema.Array(WorkspaceSchema)),
}).check(
	Schema.makeFilter((catalogue) => {
		const issues: string[] = [];
		for (const field of ["id", "name", "todo_path"] as const) {
			const values = catalogue.workspaces.map((workspace) =>
				field === "name" ? workspace.name.toLowerCase() : workspace[field]
			);
			if (new Set(values).size !== values.length) issues.push(`Duplicate Workspace ${field}`);
		}
		if (
			catalogue.active_workspace_id !== null &&
			!catalogue.workspaces.some((w) => w.id === catalogue.active_workspace_id)
		)
			issues.push("Active workspace is missing");
		return issues;
	})
);
export const workspaceSchema = effectValidator(WorkspaceSchema);
export const catalogueSchema = effectValidator(CatalogueSchema);
export { todoItemSchema, todoFileSchema } from "./todo";
export type { TodoFile } from "./todo";
export type Catalogue = typeof CatalogueSchema.Type;
export const WorkspaceCreationRequest = Schema.Struct({
	name: Schema.mutableKey(WorkspaceName),
	color: Schema.mutableKey(WorkspaceColor),
	todoPath: Schema.mutableKey(TodoPath),
	creationToken: Schema.mutableKey(Schema.optional(UUID)),
});
export const createWorkspaceRequestSchema = effectValidator(WorkspaceCreationRequest);
const SessionSchema = Schema.Union([
	Schema.Struct({
		status: Schema.Literal("ready"),
		catalogue: CatalogueSchema,
		todo_file: TodoFileSchema,
	}),
	Schema.Struct({
		status: Schema.Literal("empty"),
		catalogue: CatalogueSchema,
		warning: Schema.NullOr(Schema.String),
	}),
	Schema.Struct({ status: Schema.Literal("unavailable"), error: Schema.NonEmptyString }),
]).check(
	Schema.makeFilter((session) => {
		if (session.status !== "ready") return;
		const active = session.catalogue.workspaces.find(
			(w) => w.id === session.catalogue.active_workspace_id
		);
		return !active || active.todo_path !== session.todo_file.path
			? "Loaded Todo file must belong to the Active workspace"
			: undefined;
	})
);
export const sessionSchema = effectValidator(SessionSchema);
const UndoLabel = Schema.Literals([
	"Undo creation",
	"Undo edit",
	"Undo completion",
	"Undo uncompletion",
	"Undo deletion",
	"Undo reordering",
	"Undo move",
]);
export type UndoLabel = typeof UndoLabel.Type;
const ConfirmedSessionSchema = Schema.Struct({
	scope: UUID,
	revision: Revision,
	undoLabel: Schema.optional(UndoLabel),
	session: SessionSchema,
});
export const confirmedSessionSchema = effectValidator(ConfirmedSessionSchema);
export type ConfirmedSession = typeof ConfirmedSessionSchema.Type;
const Rejected = Schema.Struct({
	status: Schema.Literal("rejected"),
	message: Schema.NonEmptyString,
});
export const sessionOutcomeSchema = effectValidator(
	Schema.Union([
		Schema.Struct({ status: Schema.Literal("applied"), confirmed: ConfirmedSessionSchema }),
		Rejected,
	])
);
export const switchWorkspaceRequestSchema = effectValidator(Schema.Struct({ workspaceId: UUID }));
export const deleteWorkspaceRequestSchema = switchWorkspaceRequestSchema;
export const workspaceReadSchema = effectValidator(
	Schema.Union([
		Schema.Struct({
			status: Schema.Literal("ready"),
			workspace: WorkspaceSchema,
			todo_file: TodoFileSchema,
			confirmation: Schema.NullOr(
				Schema.Struct({
					scope: UUID,
					revision: Revision,
					undoLabel: Schema.optional(UndoLabel),
				})
			),
		}).check(
			Schema.makeFilter((value) =>
				value.workspace.todo_path === value.todo_file.path
					? undefined
					: "Todo file must belong to the requested Workspace"
			)
		),
		Rejected,
	])
);
export type WorkspaceRead = ReturnType<typeof workspaceReadSchema.parse>;
const TodoMutationRequest = Schema.Struct({
	scope: UUID,
	revision: Revision,
	workspaceId: UUID,
	lineNumber: TodoItemSchema.fields.line_number,
	expectedRaw: Schema.String,
});
export const todoMutationRequestSchema = effectValidator(TodoMutationRequest);
const ConfirmedTodoSchema = Schema.Struct({
	scope: Schema.mutableKey(UUID),
	revision: Schema.mutableKey(Revision),
	workspaceId: Schema.mutableKey(UUID),
	undoLabel: Schema.optional(UndoLabel),
	todo_file: TodoFileSchema,
});
export const confirmedTodoSchema = effectValidator(ConfirmedTodoSchema);
export const undoTodoRequestSchema = effectValidator(
	Schema.Struct({ scope: UUID, revision: Revision, workspaceId: UUID })
);
export type ConfirmedTodo = typeof ConfirmedTodoSchema.Type;
export const todoOutcomeSchema = effectValidator(
	Schema.Union([
		Schema.Struct({
			status: Schema.Literal("applied"),
			confirmed: ConfirmedTodoSchema,
			notice: Schema.optional(Schema.NonEmptyString),
		}),
		Schema.Struct({
			status: Schema.Literal("conflict"),
			confirmed: ConfirmedTodoSchema,
			message: Schema.NonEmptyString,
		}),
		Rejected,
	])
);
export const setTodoCompletionRequestSchema = effectValidator(
	Schema.Struct({ ...TodoMutationRequest.fields, completed: Schema.Boolean })
);
export const moveTodoOnBoardRequestSchema = effectValidator(
	Schema.Struct({ ...TodoMutationRequest.fields, column: BoardDestination })
);
const TodoMutationTarget = Schema.Struct({
	lineNumber: TodoMutationRequest.fields.lineNumber,
	expectedRaw: TodoMutationRequest.fields.expectedRaw,
});
const BulkTodoMutationRequest = Schema.Struct({
	scope: UUID,
	revision: Revision,
	workspaceId: UUID,
	targets: Schema.mutable(Schema.Array(TodoMutationTarget)).check(
		Schema.isMinLength(1),
		Schema.makeFilter((targets) => {
			const lines = targets.map((target) => target.lineNumber);
			return new Set(lines).size !== lines.length
				? "Todo item positions must be unique"
				: undefined;
		})
	),
});
export const bulkSetTodoCompletionRequestSchema = effectValidator(
	Schema.Struct({ ...BulkTodoMutationRequest.fields, completed: Schema.Boolean })
);
/** Displayed cards of one board column in their new order; hidden cards keep their slots. */
export const reorderTodosOnBoardRequestSchema = effectValidator(
	Schema.Struct({ ...BulkTodoMutationRequest.fields, column: BoardDestination }).check(
		Schema.makeFilter((input) =>
			input.targets.length < 2 ? "Reordering needs at least two Todo items" : undefined
		)
	)
);
export const bulkDeleteTodosRequestSchema = effectValidator(
	BulkTodoMutationRequest.check(
		Schema.makeFilter((input) =>
			input.targets.some(
				(target) =>
					/^\p{White_Space}*$/u.test(target.expectedRaw) || target.expectedRaw.includes("\n")
			)
				? "Expected Todo-item content must be one nonempty line"
				: undefined
		)
	)
);
export {
	createTodoRequestSchema,
	normalizeTodoDescription,
	todoTagSchema,
	todoDateSchema,
	todoMetadataSchema,
} from "./todo-creation";
export const editTodoRequestSchema = effectValidator(
	Schema.Struct({
		...TodoMutationRequest.fields,
		...todoCreationFields,
		creationDate: Schema.NullOr(TodoDate),
		completed: Schema.Boolean,
	}).check(Schema.makeFilter((input) => todoCreationIssues(input, true)))
);
export const reorderTodoRequestSchema = effectValidator(
	Schema.Struct({
		scope: UUID,
		revision: Revision,
		workspaceId: UUID,
		lineNumbers: Schema.mutable(Schema.Array(TodoMutationRequest.fields.lineNumber)).check(
			Schema.isMinLength(2),
			Schema.makeFilter((values) =>
				new Set(values).size === values.length ? undefined : "Todo item positions must be unique"
			)
		),
	})
);
export const SavedViewName = Schema.NonEmptyString.check(Schema.isTrimmed());
export const SavedViewNameForm = Schema.Struct({ name: Schema.mutableKey(SavedViewName) });
export const SavedViewFilters = Schema.Struct({
	status: Schema.Literals(["all", "open", "completed"]),
	search: Schema.String,
	project: Schema.NullOr(TodoTag),
	context: Schema.NullOr(TodoTag),
	priority: Schema.NullOr(TodoPriority),
	due: Schema.NullOr(Schema.Literals(["overdue", "today", "upcoming", "none", "invalid"])),
}).check(
	Schema.makeFilter((value) =>
		value.status === "completed" && (value.due !== null || value.priority !== null)
			? "Completed views cannot filter by Due date or Priority."
			: undefined
	)
);
const SavedViewSchema = Schema.Struct({
	id: UUID,
	workspace_id: UUID,
	name: SavedViewName,
	filters: SavedViewFilters,
});
export type SavedView = typeof SavedViewSchema.Type;
export type SavedViewFilterValues = typeof SavedViewFilters.Type;
export const savedViewsFileSchema = effectValidator(
	Schema.Struct({
		version: Schema.Literal(1),
		views: Schema.Array(SavedViewSchema),
	}).check(
		Schema.makeFilter((file) => {
			const ids = file.views.map((view) => view.id);
			const names = file.views.map((view) =>
				JSON.stringify([view.workspace_id, view.name.toLowerCase()])
			);
			return new Set(ids).size !== ids.length || new Set(names).size !== names.length
				? "Duplicate saved view."
				: undefined;
		})
	)
);
const savedViewsOutcomeSchema = effectValidator(
	Schema.Union([
		Schema.Struct({
			status: Schema.Literal("applied"),
			workspaceId: UUID,
			views: Schema.Array(SavedViewSchema),
		}).check(
			Schema.makeFilter((value) =>
				value.views.some((view) => view.workspace_id !== value.workspaceId)
					? "Saved views must belong to the requested Workspace"
					: undefined
			)
		),
		Rejected,
	])
);
export const saveViewRequestSchema = effectValidator(
	Schema.Struct({ workspaceId: UUID, name: SavedViewName, filters: SavedViewFilters })
);
export const deleteViewRequestSchema = effectValidator(
	Schema.Struct({ workspaceId: UUID, viewId: UUID })
);
export const emptyRequestSchema = effectValidator(Schema.Record(Schema.String, Schema.Never));
export const setWorkspaceSortOrderRequestSchema = effectValidator(
	Schema.Struct({ scope: UUID, revision: Revision, workspaceId: UUID, sortOrder: TodoSortOrder })
);
export const setWorkspaceShowDeferredRequestSchema = effectValidator(
	Schema.Struct({
		scope: UUID,
		revision: Revision,
		workspaceId: UUID,
		showDeferred: Schema.Boolean,
	})
);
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
		switchWorkspace: (request) => call("switchWorkspace", request),
		selectTodoFile: (request) => call("selectTodoFile", request),
		selectNewTodoFile: (request) => call("selectNewTodoFile", request),
		createWorkspace: (request) => call("createWorkspace", request),
	};
}
declare global {
	interface Window {
		desktop: DesktopAPI & TodoFileObservation & SystemResumeObservation;
	}
}
