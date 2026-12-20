import type {
	ConfirmedSession,
	ConfirmedTodo,
	DesktopRequest,
	DesktopResponse,
	TodoFileChange,
} from "@tuxedo/contracts";

export type ObservedRevision = Pick<TodoFileChange, "scope" | "revision">;

export type CompletionRequest = DesktopRequest<"setTodoCompletion">;
export type UndoRequest = DesktopRequest<"undoTodo">;

export type PendingWrite =
	| { readonly kind: "completion"; readonly request: CompletionRequest }
	| { readonly kind: "undo"; readonly request: UndoRequest };

/** `setTodoCompletion` and `undoTodo` share the Todo outcome. */
export type TodoOutcome = DesktopResponse<"setTodoCompletion">;

export type SessionState = {
	readonly shown: ConfirmedSession | null;
	readonly observed: ObservedRevision | null;
	readonly listening: boolean;
	readonly reading: boolean;
	readonly readFailure: string | null;
	readonly pending: PendingWrite | null;
	/** Owes a `refreshSession` before writes: a write was rejected or its outcome is unknown. */
	readonly recovering: boolean;
	readonly notice: string | null;
};

export type SessionCommand =
	| { readonly _tag: "Read"; readonly refresh: boolean }
	| { readonly _tag: "Write"; readonly write: PendingWrite };

export type SessionStep = { readonly state: SessionState; readonly command: SessionCommand | null };

export const initialSession: SessionState = {
	shown: null,
	observed: null,
	listening: false,
	reading: false,
	readFailure: null,
	pending: null,
	recovering: false,
	notice: null,
};

const stay = (state: SessionState): SessionStep => ({ state, command: null });

function isBehind({ shown, observed }: SessionState): boolean {
	if (observed === null) return false;
	if (shown === null) return true;
	return observed.scope !== shown.scope || observed.revision > shown.revision;
}

function readCommand(state: SessionState): SessionStep {
	return {
		state: { ...state, reading: true },
		command: { _tag: "Read", refresh: state.recovering },
	};
}

function next(state: SessionState): SessionStep {
	const due =
		state.listening &&
		!state.reading &&
		state.pending === null &&
		(state.shown === null || state.recovering || isBehind(state));
	return due ? readCommand(state) : stay(state);
}

export function canWrite(state: SessionState): boolean {
	return (
		state.listening &&
		state.shown?.session.status === "ready" &&
		!state.reading &&
		state.pending === null &&
		!state.recovering &&
		state.readFailure === null &&
		!isBehind(state)
	);
}

export function startedListening(state: SessionState): SessionStep {
	return next({ ...state, listening: true });
}

export function observedChange(state: SessionState, change: ObservedRevision): SessionStep {
	const { observed } = state;
	const newer =
		observed === null || observed.scope !== change.scope || change.revision > observed.revision;
	// A repeated or older notification adds nothing, so it cannot restart a failed read.
	return newer ? next({ ...state, observed: change }) : stay(state);
}

export function readSucceeded(state: SessionState, confirmed: ConfirmedSession): SessionStep {
	const { shown } = state;
	// A recovery finding the catalogue unavailable keeps the last display read-only. Both refusals
	// keep any owed recovery and offer Retry rather than rereading in a loop.
	if (
		state.recovering &&
		shown?.session.status === "ready" &&
		confirmed.session.status === "unavailable"
	)
		return readFailed(state, confirmed.session.error);
	const accepted =
		shown === null || shown.scope !== confirmed.scope || confirmed.revision >= shown.revision;
	if (!accepted) return readFailed(state, "The Workspace session answered with an older revision.");
	// Scope is fixed per backend, so another scope's notification is obsolete once this one answers.
	const observed = state.observed?.scope === confirmed.scope ? state.observed : null;
	return next({
		...state,
		shown: confirmed,
		observed,
		reading: false,
		readFailure: null,
		recovering: false,
	});
}

export function readFailed(state: SessionState, reason: string): SessionStep {
	return stay({ ...state, reading: false, readFailure: reason });
}

export function retried(state: SessionState): SessionStep {
	return state.listening && !state.reading && state.pending === null
		? readCommand(state)
		: stay(state);
}

export function dismissedNotice(state: SessionState): SessionStep {
	return stay({ ...state, notice: null });
}

export type Identity = UndoRequest;

export function identityOf(shown: ConfirmedSession | null): Identity | null {
	return shown?.session.status === "ready" && shown.session.catalogue.active_workspace_id !== null
		? {
				scope: shown.scope,
				revision: shown.revision,
				workspaceId: shown.session.catalogue.active_workspace_id,
			}
		: null;
}

const sameIdentity = (a: Identity | null, b: Identity | null) =>
	a !== null &&
	b !== null &&
	a.scope === b.scope &&
	a.revision === b.revision &&
	a.workspaceId === b.workspaceId;

type ReadySession = ConfirmedSession & {
	readonly session: Extract<ConfirmedSession["session"], { status: "ready" }>;
};

function currentReady(
	state: SessionState,
	rendered: Identity | null
): { readonly shown: ReadySession; readonly identity: Identity } | null {
	const identity = identityOf(state.shown);
	return canWrite(state) && identity !== null && sameIdentity(identity, rendered)
		? { shown: state.shown as ReadySession, identity }
		: null;
}

function submit(state: SessionState, write: PendingWrite): SessionStep {
	return { state: { ...state, pending: write, notice: null }, command: { _tag: "Write", write } };
}

export type CompletionTarget = Pick<CompletionRequest, "lineNumber" | "expectedRaw" | "completed">;

// Rebuilds the request from the confirmed snapshot, never from the rendered row.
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
		kind: "completion",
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
	return submit(state, { kind: "undo", request: current.identity });
}

const isPending = ({ pending }: SessionState, write: PendingWrite) =>
	pending?.kind === write.kind && sameIdentity(pending.request, write.request);

// The shown identity must still be the request's, so a late result cannot land on another
// Workspace that shares the path.
function merge(
	shown: ConfirmedSession | null,
	request: PendingWrite["request"],
	confirmed: ConfirmedTodo
): ConfirmedSession | null {
	if (
		shown === null ||
		shown.session.status !== "ready" ||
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
		// An absent label means the backend cleared Undo.
		...(confirmed.undoLabel ? { undoLabel: confirmed.undoLabel } : {}),
	};
}

function uncertain(state: SessionState, reason: string): SessionStep {
	return next({
		...state,
		pending: null,
		recovering: true,
		notice: `Could not confirm the change (${reason}). It was not sent again.`,
	});
}

export function writeAnswered(
	state: SessionState,
	write: PendingWrite,
	outcome: TodoOutcome
): SessionStep {
	if (!isPending(state, write)) return stay(state);
	if (outcome.status === "rejected")
		return next({ ...state, pending: null, recovering: true, notice: outcome.message });
	const shown = merge(state.shown, write.request, outcome.confirmed);
	if (shown === null) return uncertain(state, "the reply did not match the request");
	const notice = outcome.status === "conflict" ? outcome.message : (outcome.notice ?? null);
	return next({ ...state, shown, pending: null, notice });
}

export function writeFailed(state: SessionState, write: PendingWrite, reason: string): SessionStep {
	return isPending(state, write) ? uncertain(state, reason) : stay(state);
}
