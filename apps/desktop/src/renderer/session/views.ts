import type { DesktopResponse, SavedViewFilterValues } from "@tuxedo/contracts";

import {
	activeWorkspaceId,
	canWrite,
	initialSession,
	stay,
	submit,
	type SessionState,
	type SessionStep,
	type ViewsRequest,
} from "./state";

export function loadViews(state: SessionState, workspaceId: string): SessionStep {
	const request = state.views.request + 1;
	return {
		state: { ...state, views: { workspaceId, request, loading: true, views: [], error: null } },
		commands: [{ _tag: "ReadViews", workspaceId, request }],
	};
}

export function syncViews(state: SessionState): SessionStep {
	const active = activeWorkspaceId(state.shown);
	if (active === state.views.workspaceId) return stay(state);
	if (active !== null) return loadViews(state, active);
	return stay({ ...state, views: { ...initialSession.views, request: state.views.request + 1 } });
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
