import type { ConfirmedSession, ConfirmedTodo, DesktopResponse } from "@tuxedo/contracts";

import { accept, next } from "./reconcile";
import {
	identityOf,
	isPending,
	isReady,
	sameIdentity,
	stay,
	submit,
	type Answer,
	type Identity,
	type Operation,
	type SessionState,
	type SessionStep,
	type SessionWrite,
	type TodoWrite,
	type ViewWrite,
} from "./state";
import { loadViews } from "./views";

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
	// A refused preference may mean a stale List.
	if (reply.status === "rejected")
		return next({
			...settle(state),
			recovering: state.recovering || preference,
			notice: reply.message,
		});
	const accepted = accept(settle(state), reply.confirmed);
	return accepted === null
		? uncertain(state, "the Workspace session answered with an older revision")
		: next(accepted);
}

// The chosen file continues the action that opened the dialog. Cancelling changes nothing.
function answeredFile(
	state: SessionState,
	reply: DesktopResponse<"selectTodoFile" | "selectNewTodoFile">
): SessionStep {
	const { choosing } = state;
	const settled = { ...settle(state), choosing: null };
	if (reply === null || choosing === null) return next(settled);
	if (choosing._tag === "SaveTo")
		return next(
			settled.location === null || typeof reply === "string"
				? settled
				: { ...settled, location: { ...settled.location, loading: false, file: reply } }
		);
	const file = typeof reply === "string" ? { todoPath: reply } : reply;
	return choosing._tag === "Locate"
		? submit(settled, {
				kind: "locateTodoFile",
				request: { workspaceId: choosing.workspaceId, todoPath: file.todoPath },
			})
		: submit(settled, { kind: "createWorkspace", request: file });
}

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
		case "appendTodoLine":
		case "editTodoLine":
		case "setTodoCompletion":
		case "bulkSetTodoCompletion":
		case "deleteTodo":
		case "bulkDeleteTodos":
		case "reorderTodo":
		case "undoTodo":
			return answeredTodo(state, answer.request, answer.reply);
		case "switchWorkspace":
		case "createWorkspace":
		case "deleteWorkspace":
		case "editWorkspace":
		case "locateTodoFile":
		case "setWorkspaceSortOrder":
		case "setWorkspaceShowDeferred":
			return answeredSession(state, answer.kind, answer.reply);
		case "saveView":
		case "deleteView":
			return answeredViews(state, answer);
		case "selectTodoFile":
		case "selectNewTodoFile":
			return answeredFile(state, answer.reply);
	}
}

export function failed(state: SessionState, operation: Operation, reason: string): SessionStep {
	if (!isPending(state, operation)) return stay(state);
	switch (operation.kind) {
		case "selectTodoFile":
		case "selectNewTodoFile":
			return next({
				...settle(state),
				choosing: null,
				notice: `Could not open the file dialog: ${reason}`,
			});
		case "saveView":
		case "deleteView":
			return recoverViews(state, operation.request.workspaceId, reason);
		default:
			return uncertain(state, reason);
	}
}
