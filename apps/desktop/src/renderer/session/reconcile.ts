import type { ConfirmedSession, DesktopResponse } from "@tuxedo/contracts";

import {
	isBehind,
	isReady,
	isStarting,
	stay,
	type ObservedRevision,
	type SessionState,
	type SessionStep,
} from "./state";
import { syncViews } from "./views";

// The suggestion belongs to one visit of the start screen, since saving a file makes it stale.
function syncLocation(state: SessionState): SessionStep {
	if (!isStarting(state.shown))
		return stay(state.location === null ? state : { ...state, location: null });
	if (state.location !== null) return stay(state);
	return {
		state: { ...state, location: { loading: true, file: null, existing: null } },
		commands: [{ _tag: "SuggestFile" }],
	};
}

export function fileSuggested(
	state: SessionState,
	reply: DesktopResponse<"suggestTodoFile">
): SessionStep {
	if (!state.location?.loading) return stay(state);
	const file =
		reply === null ? null : { todoPath: reply.todoPath, creationToken: reply.creationToken };
	return stay({
		...state,
		location: { loading: false, file, existing: reply?.existing ?? null },
	});
}

export function next(state: SessionState): SessionStep {
	const location = syncLocation(state);
	const synced = syncViews(location.state);
	const views = { ...synced, commands: [...location.commands, ...synced.commands] };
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

export function accept(state: SessionState, confirmed: ConfirmedSession): SessionState | null {
	const { shown } = state;
	if (shown !== null && shown.scope === confirmed.scope && confirmed.revision < shown.revision)
		return null;
	// Scope is fixed per backend, so another scope's notification is obsolete.
	const observed = state.observed?.scope === confirmed.scope ? state.observed : null;
	return {
		...state,
		shown: confirmed,
		external: confirmed.revision,
		observed,
		readFailure: null,
		recovering: false,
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

export const refreshed = (state: SessionState): SessionStep => read(state, true);

export function dismissedNotice(state: SessionState): SessionStep {
	return stay({ ...state, notice: null });
}
