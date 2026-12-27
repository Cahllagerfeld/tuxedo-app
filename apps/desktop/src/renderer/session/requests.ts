import type { DesktopRequest, TodoSortOrder } from "@tuxedo/contracts";

import {
	activeWorkspaceId,
	canManage,
	canWrite,
	identityOf,
	sameIdentity,
	stay,
	submit,
	type FileChoice,
	type Identity,
	type ReadySession,
	type SessionState,
	type SessionStep,
} from "./state";

export function currentReady(state: SessionState, rendered: Identity | null) {
	const identity = identityOf(state.shown);
	return canWrite(state) && identity !== null && sameIdentity(identity, rendered)
		? { shown: state.shown as ReadySession, identity }
		: null;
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

export function requestedSwitch(state: SessionState, workspaceId: string): SessionStep {
	if (activeWorkspaceId(state.shown) === workspaceId) return stay(state);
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

export function requestedEdit(
	state: SessionState,
	request: DesktopRequest<"editWorkspace">
): SessionStep {
	return canManage(state) ? submit(state, { kind: "editWorkspace", request }) : stay(state);
}

export function requestedFile(state: SessionState, choice: FileChoice): SessionStep {
	if (!canManage(state)) return stay(state);
	const create = choice._tag === "New" || choice._tag === "SaveTo";
	return create
		? submit(state, { kind: "selectNewTodoFile", request: {}, choice })
		: submit(state, { kind: "selectTodoFile", request: {}, choice });
}
