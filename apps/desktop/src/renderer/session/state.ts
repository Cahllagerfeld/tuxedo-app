import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import type {
	ConfirmedSession,
	DesktopRequest,
	DesktopResponse,
	SavedView,
	TodoFileChange,
} from "@tuxedo/contracts";

/** Skips the deep check for data already validated at the Desktop bridge. */
export const opaque = <A>() =>
	Schema.declare((value: unknown): value is A => typeof value === "object" && value !== null);
export const Confirmed = opaque<ConfirmedSession>();

export type ObservedRevision = Pick<TodoFileChange, "scope" | "revision">;

export type LineWrite = "appendTodoLine" | "editTodoLine";
export type TodoWrite =
	| LineWrite
	| "setTodoCompletion"
	| "bulkSetTodoCompletion"
	| "deleteTodo"
	| "bulkDeleteTodos"
	| "reorderTodo"
	| "undoTodo";
export type SessionWrite =
	| "switchWorkspace"
	| "createWorkspace"
	| "deleteWorkspace"
	| "editWorkspace"
	| "locateTodoFile"
	| "setWorkspaceSortOrder"
	| "setWorkspaceShowDeferred";
export type ViewWrite = "saveView" | "deleteView";
type FilePicker = "selectTodoFile" | "selectNewTodoFile";
export type OperationKind = TodoWrite | SessionWrite | ViewWrite | FilePicker;

/** A file picker carries why it opened, so its answer continues the right action. */
export type Submission<K extends OperationKind> = {
	readonly kind: K;
	readonly request: DesktopRequest<K>;
} & (K extends FilePicker ? { readonly choice: FileChoice } : unknown);

export type Operation<K extends OperationKind = OperationKind> = {
	[P in K]: Submission<P> & { readonly id: number };
}[K];

export type Answer<K extends OperationKind = OperationKind> = {
	[P in K]: Operation<P> & { readonly reply: DesktopResponse<P> };
}[K];

export type SavedViews = {
	readonly workspaceId: string | null;
	readonly request: number;
	readonly loading: boolean;
	readonly views: readonly SavedView[];
	readonly error: string | null;
};

export type ViewsRequest = { readonly workspaceId: string; readonly request: number };

export const FileChoice = UiSchema.TaggedEnum({
	Open: {},
	New: {},
	SaveTo: {},
	Locate: { workspaceId: Schema.String },
});
export type FileChoice = typeof FileChoice.Type;

/** Where the first Todo item goes before any Workspace exists. */
export type StartLocation = {
	readonly loading: boolean;
	readonly file: DesktopResponse<"selectNewTodoFile">;
	readonly existing: string | null;
};

export type SessionState = {
	readonly shown: ConfirmedSession | null;
	// The last revision that may hold changes made outside this app, not only our own confirmed write.
	readonly external: number;
	readonly observed: ObservedRevision | null;
	readonly listening: boolean;
	readonly reading: boolean;
	readonly readFailure: string | null;
	readonly pending: Operation | null;
	readonly issued: number;
	readonly recovering: boolean;
	readonly notice: string | null;
	/** The last notice that said the List hides a new item, to recognise it while it is shown. */
	readonly hiddenNotice: string | null;
	readonly location: StartLocation | null;
	readonly views: SavedViews;
};

export type SessionCommand =
	| { readonly _tag: "Read"; readonly refresh: boolean }
	| { readonly _tag: "Run"; readonly operation: Operation }
	| { readonly _tag: "SuggestFile" }
	| ({ readonly _tag: "ReadViews" } & ViewsRequest);

export type SessionStep = {
	readonly state: SessionState;
	readonly commands: readonly SessionCommand[];
};

export const initialSession: SessionState = {
	shown: null,
	external: 0,
	observed: null,
	listening: false,
	reading: false,
	readFailure: null,
	pending: null,
	issued: 0,
	recovering: false,
	notice: null,
	hiddenNotice: null,
	location: null,
	views: { workspaceId: null, request: 0, loading: false, views: [], error: null },
};

export const stay = (state: SessionState): SessionStep => ({ state, commands: [] });

export type ReadySession = ConfirmedSession & {
	readonly session: Extract<ConfirmedSession["session"], { status: "ready" }>;
};

export const isReady = (shown: ConfirmedSession | null): shown is ReadySession =>
	shown?.session.status === "ready";

/** No Workspace has been saved yet, so the first Todo item creates one. */
export const isStarting = (shown: ConfirmedSession | null): boolean =>
	shown?.session.status === "empty" && shown.session.catalogue.workspaces.length === 0;

export const activeWorkspaceId = (shown: ConfirmedSession | null): string | null =>
	isReady(shown) ? shown.session.catalogue.active_workspace_id : null;

export const activeWorkspace = ({ session: { catalogue } }: ReadySession) =>
	catalogue.workspaces.find(({ id }) => id === catalogue.active_workspace_id);

export function isBehind({ shown, observed }: SessionState): boolean {
	if (observed === null) return false;
	if (shown === null) return true;
	return observed.scope !== shown.scope || observed.revision > shown.revision;
}

export const canWrite = (state: SessionState): boolean => canManage(state) && isReady(state.shown);

export function canManage(state: SessionState): boolean {
	return (
		state.listening &&
		state.shown !== null &&
		state.shown.session.status !== "unavailable" &&
		!state.reading &&
		state.pending === null &&
		!state.recovering &&
		state.readFailure === null &&
		!isBehind(state)
	);
}

const activities: Record<OperationKind, string> = {
	appendTodoLine: "Adding…",
	editTodoLine: "Saving…",
	setTodoCompletion: "Saving…",
	bulkSetTodoCompletion: "Saving…",
	deleteTodo: "Deleting…",
	bulkDeleteTodos: "Deleting…",
	reorderTodo: "Moving…",
	undoTodo: "Undoing…",
	switchWorkspace: "Opening Workspace…",
	createWorkspace: "Opening Todo file…",
	deleteWorkspace: "Removing Workspace…",
	editWorkspace: "Saving Workspace…",
	locateTodoFile: "Opening Todo file…",
	setWorkspaceSortOrder: "Saving sort order…",
	setWorkspaceShowDeferred: "Saving Show deferred…",
	saveView: "Saving view…",
	deleteView: "Deleting view…",
	selectTodoFile: "Choosing a Todo file…",
	selectNewTodoFile: "Choosing a Todo file…",
};

export function activity(state: SessionState): string | null {
	if (state.pending !== null) return activities[state.pending.kind];
	return state.reading ? "Refreshing…" : null;
}

export type Identity = DesktopRequest<"undoTodo">;

export function identityOf(shown: ConfirmedSession | null): Identity | null {
	const workspaceId = activeWorkspaceId(shown);
	return shown !== null && workspaceId !== null
		? { scope: shown.scope, revision: shown.revision, workspaceId }
		: null;
}

export const sameIdentity = (a: Identity | null, b: Identity | null) =>
	a !== null &&
	b !== null &&
	a.scope === b.scope &&
	a.revision === b.revision &&
	a.workspaceId === b.workspaceId;

export function submit<K extends OperationKind>(
	state: SessionState,
	submission: Submission<K>
): SessionStep {
	const operation = { ...submission, id: state.issued + 1 } as Operation;
	return {
		state: { ...state, pending: operation, issued: operation.id, notice: null },
		commands: [{ _tag: "Run", operation }],
	};
}

export const isPending = ({ pending }: SessionState, operation: Pick<Operation, "id">) =>
	pending?.id === operation.id;
