import type { TodoItem } from "@tuxedo/contracts/todo";
import type { ItemTarget } from "../reader/state";
import { currentReady } from "./requests";
import { stay, submit, type Identity, type SessionState, type SessionStep } from "./state";

const mutationTarget = (item: TodoItem) => ({
	lineNumber: item.line_number,
	expectedRaw: item.raw,
});

function displayed(state: SessionState, identity: Identity | null, targets: readonly ItemTarget[]) {
	const current = currentReady(state, identity);
	if (!current || targets.length === 0) return null;
	const items = current.shown.session.todo_file.items;
	const found = targets.map((target) =>
		items.find((item) => item.line_number === target.line && item.raw === target.raw)
	);
	return found.every((item) => item !== undefined)
		? { identity: current.identity, items: found }
		: null;
}

export function requestedDeletion(
	state: SessionState,
	identity: Identity | null,
	targets: readonly ItemTarget[]
): SessionStep {
	const current = displayed(state, identity, targets);
	if (!current) return stay(state);
	const [only, ...rest] = current.items;
	return rest.length === 0 && only !== undefined
		? submit(state, {
				kind: "deleteTodo",
				request: { ...current.identity, ...mutationTarget(only) },
			})
		: submit(state, {
				kind: "bulkDeleteTodos",
				request: { ...current.identity, targets: current.items.map(mutationTarget) },
			});
}

export function requestedBulkCompletion(
	state: SessionState,
	identity: Identity | null,
	targets: readonly ItemTarget[],
	completed: boolean
): SessionStep {
	const current = displayed(state, identity, targets);
	const changing = current?.items.filter((item) => item.completed !== completed) ?? [];
	if (!current || changing.length === 0) return stay(state);
	return submit(state, {
		kind: "bulkSetTodoCompletion",
		request: { ...current.identity, targets: changing.map(mutationTarget), completed },
	});
}

/** `order` lists displayed items in their new order; they swap among their own positions. */
export function requestedReorder(
	state: SessionState,
	identity: Identity | null,
	order: readonly ItemTarget[]
): SessionStep {
	const current = displayed(state, identity, order);
	if (!current || order.length < 2) return stay(state);
	return submit(state, {
		kind: "reorderTodo",
		request: { ...current.identity, lineNumbers: current.items.map((item) => item.line_number) },
	});
}
