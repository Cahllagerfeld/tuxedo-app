import type { TodoItem } from "@tuxedo/contracts/todo";

import type { Workspace } from "../reader/projection";
import type { ReadySession } from "../session/state";

export const scope = "6f1c2c1e-3a4b-4c5d-8e6f-7a8b9c0d1e2f";
export const workspaceId = "0b9c8d7e-6f5a-4b3c-9d2e-1f0a9b8c7d6e";
export const path = "/tmp/work.txt";

export const item = (line_number: number, raw: string, completed: boolean): TodoItem => {
	const description = raw.replace(/^x \d{4}-\d{2}-\d{2} /, "");
	return {
		line_number,
		raw,
		completed,
		priority: null,
		creation_date: null,
		completion_date: completed ? "2026-12-20" : null,
		description,
		edit: { description, metadata: [] },
		projects: [],
		contexts: [],
		metadata: {},
	};
};

export const confirmed = (
	revision: number,
	items: Array<TodoItem>,
	preferences: Partial<Pick<Workspace, "sort_order" | "show_deferred">> = {}
): ReadySession => ({
	scope,
	revision,
	session: {
		status: "ready",
		catalogue: {
			version: 1,
			active_workspace_id: workspaceId,
			workspaces: [
				{
					id: workspaceId,
					name: "Work",
					color: "blue",
					todo_path: path,
					created_at: "2026-12-01T09:00:00Z",
					...preferences,
				},
			],
		},
		todo_file: { path, items, skipped: [] },
	},
});
