import type {
	ConfirmedSession,
	ConfirmedTodo,
	DesktopRequest,
	DesktopResponse,
	TodoFileChange,
} from "@tuxedo/contracts";

/** The newest revision a change notification reported, within one backend scope. */
export type ObservedRevision = Pick<TodoFileChange, "scope" | "revision">;

export type CompletionRequest = DesktopRequest<"setTodoCompletion">;
export type UndoRequest = DesktopRequest<"undoTodo">;

/** The one session-changing request in flight, as it was sent. */
export type PendingWrite =
	| { readonly kind: "completion"; readonly request: CompletionRequest }
	| { readonly kind: "undo"; readonly request: UndoRequest };

/** `setTodoCompletion` and `undoTodo` share the Todo outcome. */
export type TodoOutcome = DesktopResponse<"setTodoCompletion">;

/**
 * What the root knows about the backend session: the displayed confirmed
 * snapshot, the newest revision any change notification reported, and the one
 * read or write in flight. Reads and writes never overlap.
 */
export type SessionState = {
	readonly shown: ConfirmedSession | null;
	readonly observed: ObservedRevision | null;
	readonly listening: boolean;
	readonly reading: boolean;
	readonly readFailure: string | null;
	readonly pending: PendingWrite | null;
	/**
	 * The displayed snapshot owes a `refreshSession` before it may be written
	 * from again: a write's outcome is unknown, or it was rejected, perhaps
	 * because the persisted Active workspace changed behind a cached session.
	 */
	readonly recovering: boolean;
	readonly notice: string | null;
};

/** The Command a transition asks the root to issue. `refresh` reads with `refreshSession`. */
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

// A notification is a wake-up signal: it never selects a file or populates the
// screen. It only says the displayed snapshot may be behind.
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

// Once idle, reads if the snapshot is missing, behind or owes a recovery read.
function next(state: SessionState): SessionStep {
	const due =
		state.listening &&
		!state.reading &&
		state.pending === null &&
		(state.shown === null || state.recovering || isBehind(state));
	return due ? readCommand(state) : stay(state);
}

/** Only an idle, current, confirmed ready snapshot may be written from. */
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

/** The change listener is installed, so the first read can no longer miss a change. */
export function startedListening(state: SessionState): SessionStep {
	return next({ ...state, listening: true });
}

/** Records a newer revision even during a read or write; reads again once idle if behind. */
export function observedChange(state: SessionState, change: ObservedRevision): SessionStep {
	const { observed } = state;
	const newer =
		observed === null || observed.scope !== change.scope || change.revision > observed.revision;
	// A repeated or older notification adds nothing, so it cannot restart a failed read.
	return newer ? next({ ...state, observed: change }) : stay(state);
}

/**
 * Accepts a read unless it would install a lower revision of the same scope.
 * A recovery that finds the catalogue unreadable keeps the last display
 * read-only and offers Retry; a switch or Home is authoritative and installed.
 */
export function readSucceeded(state: SessionState, confirmed: ConfirmedSession): SessionStep {
	const { shown } = state;
	// Both refusals keep any owed recovery and offer Retry rather than read in a loop.
	if (
		state.recovering &&
		shown?.session.status === "ready" &&
		confirmed.session.status === "unavailable"
	)
		return readFailed(state, confirmed.session.error);
	const accepted =
		shown === null || shown.scope !== confirmed.scope || confirmed.revision >= shown.revision;
	if (!accepted) return readFailed(state, "The Workspace session answered with an older revision.");
	// Scope is fixed for the life of the backend, so a notification from another
	// scope is obsolete once a read has answered from the current one.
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

/** Keeps the displayed snapshot and any owed recovery; nothing is reread until a notification or Retry. */
export function readFailed(state: SessionState, reason: string): SessionStep {
	return stay({ ...state, reading: false, readFailure: reason });
}

/** Repeats the owed read, so a failed recovery retries `refreshSession` and never the write. */
export function retried(state: SessionState): SessionStep {
	return state.listening && !state.reading && state.pending === null
		? readCommand(state)
		: stay(state);
}

export function dismissedNotice(state: SessionState): SessionStep {
	return stay({ ...state, notice: null });
}

/** The displayed snapshot a write is bound to: scope, revision and Workspace. */
export type Identity = UndoRequest;

/** The identity of a ready snapshot, or `null` when nothing can be written. */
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

// The writable snapshot and its identity, if a request rendered from `rendered` still targets it.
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

/** The Todo item a completion request targets and the state it asks for. */
export type CompletionTarget = Pick<CompletionRequest, "lineNumber" | "expectedRaw" | "completed">;

/**
 * Requests a completion state for a Todo item rendered from `identity`. Refused
 * synchronously when busy, stale, or when the target no longer matches the
 * confirmed snapshot. The request is rebuilt from the snapshot, never the row.
 */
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

/** Requests the confirmed snapshot's Undo, under the same refusal rules. */
export function requestedUndo(state: SessionState, identity: Identity | null): SessionStep {
	const current = currentReady(state, identity);
	if (!current?.shown.undoLabel) return stay(state);
	return submit(state, { kind: "undo", request: current.identity });
}

const isPending = ({ pending }: SessionState, write: PendingWrite) =>
	pending?.kind === write.kind && sameIdentity(pending.request, write.request);

// Merges a confirmed Todo file into the snapshot the write was requested from.
// The displayed scope, revision and active Workspace must still be the
// request's, so a late result cannot land on another Workspace that shares the
// path. Anything else is unrelated: another scope, Workspace or file, or no
// newer revision.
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

// The write may have committed: read with `refreshSession` and never resubmit.
function uncertain(state: SessionState, reason: string): SessionStep {
	return next({
		...state,
		pending: null,
		recovering: true,
		notice: `Could not confirm the change (${reason}). It was not sent again.`,
	});
}

/** Settles the pending write with its outcome. Ignores a reply to any other request. */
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

/** A lost, failed or malformed reply leaves the outcome unknown. */
export function writeFailed(state: SessionState, write: PendingWrite, reason: string): SessionStep {
	return isPending(state, write) ? uncertain(state, reason) : stay(state);
}
