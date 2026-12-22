import type { ConfirmedSession } from "@tuxedo/contracts";

import {
	isBehind,
	isReady,
	stay,
	type ObservedRevision,
	type SessionState,
	type SessionStep,
} from "./state";
import { syncViews } from "./views";

export function next(state: SessionState): SessionStep {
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

export const refreshed = (state: SessionState): SessionStep => read(state, true);

export function dismissedNotice(state: SessionState): SessionStep {
	return stay({ ...state, notice: null });
}

export function wentHome(state: SessionState): SessionStep {
	return stay(isReady(state.shown) ? { ...state, home: true } : state);
}
