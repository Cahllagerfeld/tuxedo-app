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
 * A read the displayed snapshot owes before it may be written from again.
 * `read` follows an explicit rejection, whose cause may be a stale identity.
 * `refresh` follows a write whose outcome is unknown: it may have committed,
 * so only `refreshSession` may establish what is on disk.
 */
export type Recovery = "read" | "refresh" | null;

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
	readonly recovery: Recovery;
	readonly notice: string | null;
};

/** The Command a transition asks the root to issue. */
export type SessionCommand =
	| { readonly _tag: "ReadSession" }
	| { readonly _tag: "RefreshSession" }
	| { readonly _tag: "Write"; readonly write: PendingWrite };

export type SessionStep = { readonly state: SessionState; readonly command: SessionCommand | null };

export const initialSession: SessionState = {
	shown: null,
	observed: null,
	listening: false,
	reading: false,
	readFailure: null,
	pending: null,
	recovery: null,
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
		command: { _tag: state.recovery === "refresh" ? "RefreshSession" : "ReadSession" },
	};
}

// Once idle, reads if the snapshot is missing, behind or owes a recovery read.
function next(state: SessionState): SessionStep {
	const due =
		state.listening &&
		!state.reading &&
		state.pending === null &&
		(state.shown === null || state.recovery !== null || isBehind(state));
	return due ? readCommand(state) : stay(state);
}

/** Only an idle, current, confirmed ready snapshot may be written from. */
export function canWrite(state: SessionState): boolean {
	return (
		state.listening &&
		state.shown?.session.status === "ready" &&
		!state.reading &&
		state.pending === null &&
		state.recovery === null &&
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

/** Accepts a read unless it would install a lower revision of the same scope. */
export function readSucceeded(state: SessionState, confirmed: ConfirmedSession): SessionStep {
	const { shown } = state;
	const accepted =
		shown === null || shown.scope !== confirmed.scope || confirmed.revision >= shown.revision;
	// Keep any owed recovery and offer Retry rather than read in a loop.
	if (!accepted)
		return stay({
			...state,
			reading: false,
			readFailure: "The Workspace session answered with an older revision.",
		});
	// Scope is fixed for the life of the backend, so a notification from another
	// scope is obsolete once a read has answered from the current one.
	const observed = state.observed?.scope === confirmed.scope ? state.observed : null;
	return next({
		...state,
		shown: confirmed,
		observed,
		reading: false,
		readFailure: null,
		recovery: null,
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

type ReadySession = ConfirmedSession & {
	readonly session: Extract<ConfirmedSession["session"], { status: "ready" }>;
};

// The displayed identity a request was bound to when it was rendered.
function currentReady(
	state: SessionState,
	identity: Pick<UndoRequest, "scope" | "revision" | "workspaceId">
): ReadySession | null {
	const { shown } = state;
	if (!canWrite(state) || shown === null || shown.session.status !== "ready") return null;
	return shown.scope === identity.scope &&
		shown.revision === identity.revision &&
		shown.session.catalogue.active_workspace_id === identity.workspaceId
		? (shown as ReadySession)
		: null;
}

function submit(state: SessionState, write: PendingWrite): SessionStep {
	return { state: { ...state, pending: write, notice: null }, command: { _tag: "Write", write } };
}

/**
 * Requests a completion state for a displayed Todo item. Refused synchronously
 * when busy, stale, or when the target no longer matches the confirmed snapshot.
 * The request is rebuilt from the snapshot, never from the row.
 */
export function requestedCompletion(state: SessionState, target: CompletionRequest): SessionStep {
	const shown = currentReady(state, target);
	const item = shown?.session.todo_file.items.find(
		(item) => item.line_number === target.lineNumber
	);
	if (!shown || !item || item.raw !== target.expectedRaw || item.completed === target.completed)
		return stay(state);
	return submit(state, {
		kind: "completion",
		request: {
			scope: shown.scope,
			revision: shown.revision,
			workspaceId: target.workspaceId,
			lineNumber: item.line_number,
			expectedRaw: item.raw,
			completed: target.completed,
		},
	});
}

/** Requests the confirmed snapshot's Undo, under the same refusal rules. */
export function requestedUndo(state: SessionState, target: UndoRequest): SessionStep {
	const shown = currentReady(state, target);
	if (!shown?.undoLabel) return stay(state);
	return submit(state, {
		kind: "undo",
		request: { scope: shown.scope, revision: shown.revision, workspaceId: target.workspaceId },
	});
}

const isPending = ({ pending }: SessionState, write: PendingWrite) =>
	pending !== null &&
	pending.kind === write.kind &&
	pending.request.scope === write.request.scope &&
	pending.request.revision === write.request.revision &&
	pending.request.workspaceId === write.request.workspaceId;

// Merges a confirmed Todo file into the snapshot it was requested from. Anything
// else is unrelated: another scope, Workspace or file, or no newer revision.
function merge(
	shown: ConfirmedSession | null,
	request: PendingWrite["request"],
	confirmed: ConfirmedTodo
): ConfirmedSession | null {
	if (
		shown === null ||
		shown.session.status !== "ready" ||
		confirmed.scope !== request.scope ||
		confirmed.workspaceId !== request.workspaceId ||
		confirmed.scope !== shown.scope ||
		confirmed.workspaceId !== shown.session.catalogue.active_workspace_id ||
		confirmed.todo_file.path !== shown.session.todo_file.path ||
		confirmed.revision <= request.revision ||
		confirmed.revision < shown.revision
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
		recovery: "refresh",
		notice: `Could not confirm the change (${reason}). It was not sent again; the List shows the Todo file as reread from disk.`,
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
		return next({ ...state, pending: null, recovery: "read", notice: outcome.message });
	const shown = merge(state.shown, write.request, outcome.confirmed);
	if (shown === null) return uncertain(state, "the reply did not match the request");
	const notice = outcome.status === "conflict" ? outcome.message : (outcome.notice ?? null);
	return next({ ...state, shown, pending: null, notice });
}

/** A lost, failed or malformed reply leaves the outcome unknown. */
export function writeFailed(state: SessionState, write: PendingWrite, reason: string): SessionStep {
	return isPending(state, write) ? uncertain(state, reason) : stay(state);
}
