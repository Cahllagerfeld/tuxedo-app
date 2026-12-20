import type {
	ConfirmedSession,
	ConfirmedTodo,
	DesktopRequest,
	DesktopResponse,
	SavedView,
	SavedViewFilterValues,
	TodoFileChange,
	TodoSortOrder,
} from "@tuxedo/contracts";

export type ObservedRevision = Pick<TodoFileChange, "scope" | "revision">;

type TodoWrite = "setTodoCompletion" | "undoTodo";
type SessionWrite =
	| "switchWorkspace"
	| "createWorkspace"
	| "deleteWorkspace"
	| "setWorkspaceSortOrder"
	| "setWorkspaceShowDeferred";
type ViewWrite = "saveView" | "deleteView";
type FilePicker = "selectTodoFile" | "selectNewTodoFile";
export type OperationKind = TodoWrite | SessionWrite | ViewWrite | FilePicker;

/** The one admitted operation; `id` tells its reply apart from any earlier one. */
export type Operation<K extends OperationKind = OperationKind> = {
	[P in K]: { readonly id: number; readonly kind: P; readonly request: DesktopRequest<P> };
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

export type SessionState = {
	readonly shown: ConfirmedSession | null;
	readonly observed: ObservedRevision | null;
	readonly listening: boolean;
	readonly reading: boolean;
	readonly readFailure: string | null;
	readonly pending: Operation | null;
	readonly issued: number;
	readonly recovering: boolean;
	readonly notice: string | null;
	readonly home: boolean;
	readonly views: SavedViews;
};

export type SessionCommand =
	| { readonly _tag: "Read"; readonly refresh: boolean }
	| { readonly _tag: "Run"; readonly operation: Operation }
	| ({ readonly _tag: "ReadViews" } & ViewsRequest);

export type SessionStep = {
	readonly state: SessionState;
	readonly commands: readonly SessionCommand[];
};

export const initialSession: SessionState = {
	shown: null,
	observed: null,
	listening: false,
	reading: false,
	readFailure: null,
	pending: null,
	issued: 0,
	recovering: false,
	notice: null,
	home: false,
	views: { workspaceId: null, request: 0, loading: false, views: [], error: null },
};

const stay = (state: SessionState): SessionStep => ({ state, commands: [] });

type ReadySession = ConfirmedSession & {
	readonly session: Extract<ConfirmedSession["session"], { status: "ready" }>;
};

const isReady = (shown: ConfirmedSession | null): shown is ReadySession =>
	shown?.session.status === "ready";

export const activeWorkspaceId = (shown: ConfirmedSession | null): string | null =>
	isReady(shown) ? shown.session.catalogue.active_workspace_id : null;

function isBehind({ shown, observed }: SessionState): boolean {
	if (observed === null) return false;
	if (shown === null) return true;
	return observed.scope !== shown.scope || observed.revision > shown.revision;
}

function loadViews(state: SessionState, workspaceId: string): SessionStep {
	const request = state.views.request + 1;
	return {
		state: { ...state, views: { workspaceId, request, loading: true, views: [], error: null } },
		commands: [{ _tag: "ReadViews", workspaceId, request }],
	};
}

// Saved views follow the shown Workspace only; Todo-file changes leave them alone.
function syncViews(state: SessionState): SessionStep {
	const active = activeWorkspaceId(state.shown);
	if (active === state.views.workspaceId) return stay(state);
	if (active !== null) return loadViews(state, active);
	return stay({ ...state, views: { ...initialSession.views, request: state.views.request + 1 } });
}

function next(state: SessionState): SessionStep {
	const views = syncViews(state);
	const current = views.state;
	const due =
		current.listening &&
		!current.reading &&
		current.pending === null &&
		(current.shown === null || current.recovering || isBehind(current));
	if (!due) return views;
	return {
		state: { ...current, reading: true },
		commands: [...views.commands, { _tag: "Read", refresh: current.recovering }],
	};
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
	setTodoCompletion: "Saving…",
	undoTodo: "Undoing…",
	switchWorkspace: "Opening Workspace…",
	createWorkspace: "Creating Workspace…",
	deleteWorkspace: "Removing Workspace…",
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

function accept(state: SessionState, confirmed: ConfirmedSession): SessionState | null {
	const { shown } = state;
	if (shown !== null && shown.scope === confirmed.scope && confirmed.revision < shown.revision)
		return null;
	// Scope is fixed per backend, so another scope's notification is obsolete.
	const observed = state.observed?.scope === confirmed.scope ? state.observed : null;
	return {
		...state,
		shown: confirmed,
		observed,
		readFailure: null,
		recovering: false,
		home: state.home && isReady(confirmed),
	};
}

export function startedListening(state: SessionState): SessionStep {
	return next({ ...state, listening: true });
}

export function observedChange(state: SessionState, change: ObservedRevision): SessionStep {
	const { observed } = state;
	const newer =
		observed === null || observed.scope !== change.scope || change.revision > observed.revision;
	return newer ? next({ ...state, observed: change }) : stay(state);
}

export function readSucceeded(state: SessionState, confirmed: ConfirmedSession): SessionStep {
	// Refusals keep the owed recovery and offer Retry instead of rereading in a loop.
	if (state.recovering && isReady(state.shown) && confirmed.session.status === "unavailable")
		return readFailed(state, confirmed.session.error);
	const accepted = accept({ ...state, reading: false }, confirmed);
	return accepted === null
		? readFailed(state, "The Workspace session answered with an older revision.")
		: next(accepted);
}

export function readFailed(state: SessionState, reason: string): SessionStep {
	return stay({ ...state, reading: false, readFailure: reason });
}

function read(state: SessionState, refresh: boolean): SessionStep {
	return state.listening && !state.reading && state.pending === null
		? { state: { ...state, reading: true }, commands: [{ _tag: "Read", refresh }] }
		: stay(state);
}

export const retried = (state: SessionState): SessionStep => read(state, state.recovering);

/** Reconciles with disk, for example to retry a missing Todo file. */
export const refreshed = (state: SessionState): SessionStep => read(state, true);

export function dismissedNotice(state: SessionState): SessionStep {
	return stay({ ...state, notice: null });
}

export function wentHome(state: SessionState): SessionStep {
	return stay(isReady(state.shown) ? { ...state, home: true } : state);
}

export type Identity = DesktopRequest<"undoTodo">;

export function identityOf(shown: ConfirmedSession | null): Identity | null {
	const workspaceId = activeWorkspaceId(shown);
	return shown !== null && workspaceId !== null
		? { scope: shown.scope, revision: shown.revision, workspaceId }
		: null;
}

const sameIdentity = (a: Identity | null, b: Identity | null) =>
	a !== null &&
	b !== null &&
	a.scope === b.scope &&
	a.revision === b.revision &&
	a.workspaceId === b.workspaceId;

function currentReady(state: SessionState, rendered: Identity | null) {
	const identity = identityOf(state.shown);
	return canWrite(state) && identity !== null && sameIdentity(identity, rendered)
		? { shown: state.shown as ReadySession, identity }
		: null;
}

type Submission = {
	[K in OperationKind]: { readonly kind: K; readonly request: DesktopRequest<K> };
}[OperationKind];

function submit(state: SessionState, submission: Submission): SessionStep {
	const operation = { ...submission, id: state.issued + 1 } as Operation;
	return {
		state: { ...state, pending: operation, issued: operation.id, notice: null },
		commands: [{ _tag: "Run", operation }],
	};
}

export type CompletionTarget = Pick<
	DesktopRequest<"setTodoCompletion">,
	"lineNumber" | "expectedRaw" | "completed"
>;

export function requestedCompletion(
	state: SessionState,
	identity: Identity | null,
	target: CompletionTarget
): SessionStep {
	const current = currentReady(state, identity);
	const item = current?.shown.session.todo_file.items.find(
		(item) => item.line_number === target.lineNumber
	);
	if (!current || !item || item.raw !== target.expectedRaw || item.completed === target.completed)
		return stay(state);
	return submit(state, {
		kind: "setTodoCompletion",
		request: {
			...current.identity,
			lineNumber: item.line_number,
			expectedRaw: item.raw,
			completed: target.completed,
		},
	});
}

export function requestedUndo(state: SessionState, identity: Identity | null): SessionStep {
	const current = currentReady(state, identity);
	if (!current?.shown.undoLabel) return stay(state);
	return submit(state, { kind: "undoTodo", request: current.identity });
}

function activeWorkspace(shown: ReadySession) {
	return shown.session.catalogue.workspaces.find(
		(workspace) => workspace.id === shown.session.catalogue.active_workspace_id
	);
}

export function requestedSortOrder(
	state: SessionState,
	identity: Identity | null,
	sortOrder: TodoSortOrder
): SessionStep {
	const current = currentReady(state, identity);
	if (!current || (activeWorkspace(current.shown)?.sort_order ?? "file") === sortOrder)
		return stay(state);
	return submit(state, {
		kind: "setWorkspaceSortOrder",
		request: { ...current.identity, sortOrder },
	});
}

export function requestedShowDeferred(
	state: SessionState,
	identity: Identity | null,
	showDeferred: boolean
): SessionStep {
	const current = currentReady(state, identity);
	if (!current || (activeWorkspace(current.shown)?.show_deferred ?? false) === showDeferred)
		return stay(state);
	return submit(state, {
		kind: "setWorkspaceShowDeferred",
		request: { ...current.identity, showDeferred },
	});
}

/** Selecting the shown Workspace only leaves Home, keeping its List and Undo. */
export function requestedSwitch(state: SessionState, workspaceId: string): SessionStep {
	if (activeWorkspaceId(state.shown) === workspaceId) return stay({ ...state, home: false });
	return canManage(state)
		? submit(state, { kind: "switchWorkspace", request: { workspaceId } })
		: stay(state);
}

export function requestedCreate(
	state: SessionState,
	request: DesktopRequest<"createWorkspace">
): SessionStep {
	return canManage(state) ? submit(state, { kind: "createWorkspace", request }) : stay(state);
}

export function requestedDelete(state: SessionState, workspaceId: string): SessionStep {
	return canManage(state)
		? submit(state, { kind: "deleteWorkspace", request: { workspaceId } })
		: stay(state);
}

export function requestedFile(state: SessionState, kind: "open" | "save"): SessionStep {
	return canManage(state)
		? submit(state, { kind: kind === "open" ? "selectTodoFile" : "selectNewTodoFile", request: {} })
		: stay(state);
}

export const viewsWritable = (
	state: SessionState,
	workspaceId: string | null
): workspaceId is string =>
	workspaceId !== null &&
	canWrite(state) &&
	activeWorkspaceId(state.shown) === workspaceId &&
	state.views.workspaceId === workspaceId &&
	!state.views.loading &&
	state.views.error === null;

export function requestedSaveView(
	state: SessionState,
	workspaceId: string | null,
	name: string,
	filters: SavedViewFilterValues
): SessionStep {
	return viewsWritable(state, workspaceId)
		? submit(state, { kind: "saveView", request: { workspaceId, name, filters } })
		: stay(state);
}

export function requestedDeleteView(
	state: SessionState,
	workspaceId: string | null,
	viewId: string
): SessionStep {
	return viewsWritable(state, workspaceId)
		? submit(state, { kind: "deleteView", request: { workspaceId, viewId } })
		: stay(state);
}

export function retriedViews(state: SessionState): SessionStep {
	const { workspaceId, loading } = state.views;
	const writing = state.pending?.kind === "saveView" || state.pending?.kind === "deleteView";
	return workspaceId === null || loading || writing ? stay(state) : loadViews(state, workspaceId);
}

const isCurrent = ({ views }: SessionState, { workspaceId, request }: ViewsRequest) =>
	views.workspaceId === workspaceId && views.request === request;

export function viewsRead(
	state: SessionState,
	key: ViewsRequest,
	reply: DesktopResponse<"readSavedViews">
): SessionStep {
	if (!isCurrent(state, key)) return stay(state);
	if (reply.status === "rejected") return viewsReadFailed(state, key, reply.message);
	return reply.workspaceId === key.workspaceId
		? stay({ ...state, views: { ...state.views, loading: false, views: reply.views, error: null } })
		: viewsReadFailed(state, key, "Saved views answered for another Workspace.");
}

export function viewsReadFailed(
	state: SessionState,
	key: ViewsRequest,
	reason: string
): SessionStep {
	return isCurrent(state, key)
		? stay({ ...state, views: { ...state.views, loading: false, error: reason } })
		: stay(state);
}

export const isPending = ({ pending }: SessionState, operation: Pick<Operation, "id">) =>
	pending?.id === operation.id;

const settle = (state: SessionState): SessionState => ({ ...state, pending: null });

// A late result must not land on another Workspace that shares the path.
function merge(
	shown: ConfirmedSession | null,
	request: Identity,
	confirmed: ConfirmedTodo
): ConfirmedSession | null {
	if (
		!isReady(shown) ||
		!sameIdentity(identityOf(shown), request) ||
		confirmed.scope !== request.scope ||
		confirmed.workspaceId !== request.workspaceId ||
		confirmed.todo_file.path !== shown.session.todo_file.path ||
		confirmed.revision <= request.revision
	)
		return null;
	return {
		scope: shown.scope,
		revision: confirmed.revision,
		session: { ...shown.session, todo_file: confirmed.todo_file },
		...(confirmed.undoLabel ? { undoLabel: confirmed.undoLabel } : {}),
	};
}

function uncertain(state: SessionState, reason: string): SessionStep {
	return next({
		...settle(state),
		recovering: true,
		notice: `Could not confirm the change (${reason}). It was not sent again.`,
	});
}

function answeredTodo(
	state: SessionState,
	request: Identity,
	reply: DesktopResponse<TodoWrite>
): SessionStep {
	if (reply.status === "rejected")
		return next({ ...settle(state), recovering: true, notice: reply.message });
	const shown = merge(state.shown, request, reply.confirmed);
	if (shown === null) return uncertain(state, "the reply did not match the request");
	const notice = reply.status === "conflict" ? reply.message : (reply.notice ?? null);
	return next({ ...settle(state), shown, notice });
}

function answeredSession(
	state: SessionState,
	kind: SessionWrite,
	reply: DesktopResponse<SessionWrite>
): SessionStep {
	const preference = kind === "setWorkspaceSortOrder" || kind === "setWorkspaceShowDeferred";
	// Lifecycle refusals change nothing; a refused preference may mean a stale List.
	if (reply.status === "rejected")
		return next({
			...settle(state),
			recovering: state.recovering || preference,
			notice: reply.message,
		});
	const opened = kind === "switchWorkspace" || kind === "createWorkspace";
	const accepted = accept({ ...settle(state), home: state.home && !opened }, reply.confirmed);
	return accepted === null
		? uncertain(state, "the Workspace session answered with an older revision")
		: next(accepted);
}

// Settling may also owe a session read for changes observed meanwhile.
function recoverViews(state: SessionState, workspaceId: string, reason: string): SessionStep {
	const views = loadViews(
		{
			...settle(state),
			notice: `Could not confirm the saved view change (${reason}). It was not sent again.`,
		},
		workspaceId
	);
	const session = next(views.state);
	return { state: session.state, commands: [...views.commands, ...session.commands] };
}

function answeredViews(state: SessionState, answer: Answer<ViewWrite>): SessionStep {
	const { reply, request } = answer;
	if (reply.status === "rejected") return next({ ...settle(state), notice: reply.message });
	const { views } = state;
	if (reply.workspaceId !== request.workspaceId || views.workspaceId !== request.workspaceId)
		return recoverViews(state, request.workspaceId, "the reply did not match the request");
	// Replacing the request makes any read still in flight obsolete.
	return next({
		...settle(state),
		views: {
			...views,
			request: views.request + 1,
			loading: false,
			views: reply.views,
			error: null,
		},
	});
}

export function answered(state: SessionState, answer: Answer): SessionStep {
	if (!isPending(state, answer)) return stay(state);
	switch (answer.kind) {
		case "setTodoCompletion":
		case "undoTodo":
			return answeredTodo(state, answer.request, answer.reply);
		case "switchWorkspace":
		case "createWorkspace":
		case "deleteWorkspace":
		case "setWorkspaceSortOrder":
		case "setWorkspaceShowDeferred":
			return answeredSession(state, answer.kind, answer.reply);
		case "saveView":
		case "deleteView":
			return answeredViews(state, answer);
		case "selectTodoFile":
		case "selectNewTodoFile":
			return next(settle(state));
	}
}

export function failed(state: SessionState, operation: Operation, reason: string): SessionStep {
	if (!isPending(state, operation)) return stay(state);
	switch (operation.kind) {
		case "selectTodoFile":
		case "selectNewTodoFile":
			return next({ ...settle(state), notice: `Could not open the file dialog: ${reason}` });
		case "saveView":
		case "deleteView":
			return recoverViews(state, operation.request.workspaceId, reason);
		default:
			return uncertain(state, reason);
	}
}
