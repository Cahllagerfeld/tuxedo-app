import type { ConfirmedSession, TodoSortOrder } from "@tuxedo/contracts";
import type { TodoItem } from "@tuxedo/contracts/todo";
import { validDueDate } from "#lib/modules/todo/domain/todo-due.ts";
import {
	summarizeTodoFile,
	type TodoFileSummary,
} from "#lib/modules/todo/domain/todo-file-summary.ts";
import { isDeferred } from "#lib/modules/todo/domain/todo-threshold.ts";

type ReadySession = Extract<ConfirmedSession["session"], { status: "ready" }>;
export type Workspace = ReadySession["catalogue"]["workspaces"][number];

/** The List as the Active workspace's saved preferences show it, with whole-file counts. */
export type ReaderProjection = {
	readonly workspace: Workspace;
	readonly path: string;
	readonly fileName: string;
	readonly summary: TodoFileSummary;
	readonly visible: readonly TodoItem[];
	readonly hiddenDeferred: number;
};

// Same ordering as the shipping List: valid Due dates first, ties and the
// undated in file order.
function byDueDate(left: TodoItem, right: TodoItem) {
	const a = validDueDate(left.metadata.due);
	const b = validDueDate(right.metadata.due);
	if (a === b) return left.line_number - right.line_number;
	if (!a) return 1;
	if (!b) return -1;
	return a < b ? -1 : 1;
}

export function projectReader(session: ReadySession, today: string): ReaderProjection {
	const workspace = session.catalogue.workspaces.find(
		(candidate) => candidate.id === session.catalogue.active_workspace_id
	);
	// The contract guarantees a ready session's file belongs to its Active workspace.
	if (!workspace) throw new Error("Ready session has no Active workspace");
	const sortOrder: TodoSortOrder = workspace.sort_order ?? "file";
	const showDeferred = workspace.show_deferred ?? false;
	const items = session.todo_file.items;
	const visible = showDeferred ? [...items] : items.filter((item) => !isDeferred(item, today));
	if (sortOrder === "due") visible.sort(byDueDate);
	return {
		workspace,
		path: session.todo_file.path,
		fileName: session.todo_file.path.split(/[\\/]/).at(-1) ?? session.todo_file.path,
		summary: summarizeTodoFile(session.todo_file),
		visible,
		hiddenDeferred: items.length - visible.length,
	};
}
