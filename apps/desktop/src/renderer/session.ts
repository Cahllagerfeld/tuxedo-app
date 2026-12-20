import type { ConfirmedSession, TodoFileChange } from "@tuxedo/contracts";

/** The newest revision a change notification reported, within one backend scope. */
export type ObservedRevision = Pick<TodoFileChange, "scope" | "revision">;

/**
 * What the root knows about the backend session: the displayed confirmed
 * snapshot, the newest revision any change notification reported, and whether
 * a read is in flight. Only one read runs at a time.
 */
export type SessionState = {
	readonly shown: ConfirmedSession | null;
	readonly observed: ObservedRevision | null;
	readonly listening: boolean;
	readonly reading: boolean;
	readonly readFailure: string | null;
};

export type SessionStep = { readonly state: SessionState; readonly read: boolean };

export const initialSession: SessionState = {
	shown: null,
	observed: null,
	listening: false,
	reading: false,
	readFailure: null,
};

// A notification is a wake-up signal: it never selects a file or populates the
// screen. It only says the displayed snapshot may be behind.
function isBehind({ shown, observed }: SessionState): boolean {
	if (observed === null) return false;
	if (shown === null) return true;
	return observed.scope !== shown.scope || observed.revision > shown.revision;
}

function next(state: SessionState): SessionStep {
	const read = state.listening && !state.reading && (state.shown === null || isBehind(state));
	return { state: read ? { ...state, reading: true } : state, read };
}

/** The change listener is installed, so the first read can no longer miss a change. */
export function startedListening(state: SessionState): SessionStep {
	return next({ ...state, listening: true });
}

/** Records a newer revision even while a read runs; reads again once idle if behind. */
export function observedChange(state: SessionState, change: ObservedRevision): SessionStep {
	const { observed } = state;
	const newer =
		observed === null || observed.scope !== change.scope || change.revision > observed.revision;
	// A repeated or older notification adds nothing, so it cannot restart a failed read.
	return newer ? next({ ...state, observed: change }) : { state, read: false };
}

/** Accepts a read unless it would install a lower revision of the same scope. */
export function readSucceeded(state: SessionState, confirmed: ConfirmedSession): SessionStep {
	const { shown } = state;
	const accepted =
		shown === null || shown.scope !== confirmed.scope || confirmed.revision >= shown.revision;
	const current = accepted ? confirmed : shown;
	// Scope is fixed for the life of the backend, so a notification from another
	// scope is obsolete once a read has answered from the current one.
	const observed = state.observed?.scope === current.scope ? state.observed : null;
	return next({ ...state, shown: current, observed, reading: false, readFailure: null });
}

/** Keeps the displayed snapshot; nothing is reread until a notification or Retry. */
export function readFailed(state: SessionState, reason: string): SessionStep {
	return { state: { ...state, reading: false, readFailure: reason }, read: false };
}

export function retried(state: SessionState): SessionStep {
	const read = state.listening && !state.reading;
	return { state: read ? { ...state, reading: true } : state, read };
}
