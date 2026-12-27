import { expect, test } from "vitest";

import type { ConfirmedSession } from "@tuxedo/contracts";
import { type TodoItem } from "@tuxedo/contracts/todo";

import type { Draft } from "./state";
import { rebaseDraft, reconcileDraft } from "./transitions";

const workspaceId = "0b9c8d7e-6f5a-4b3c-9d2e-1f0a9b8c7d6e";
const path = "/tmp/work.txt";

const shown = (revision: number, name: string, ...lines: string[]): ConfirmedSession => ({
	scope: "6f1c2c1e-3a4b-4c5d-8e6f-7a8b9c0d1e2f",
	revision,
	session: {
		status: "ready",
		catalogue: {
			version: 1,
			active_workspace_id: workspaceId,
			workspaces: [
				{
					id: workspaceId,
					name,
					color: "blue",
					todo_path: path,
					created_at: "2026-12-01T09:00:00Z",
				},
			],
		},
		todo_file: {
			path,
			items: lines.map((raw, index) => ({ line_number: index + 1, raw }) as TodoItem),
			skipped: [],
		},
	},
});

test("an inline draft survives a renamed Workspace or an appended item but not a changed Todo file", () => {
	const before = shown(1, "Todo", "Call Sam");
	const draft: Draft = {
		target: { line: 1, raw: "Call Sam" },
		text: "Call Sam tomorrow",
		error: null,
		detached: false,
		source: { scope: before.scope, revision: 1, workspaceId, path },
		submitted: null,
		completion: null,
		scroll: 0,
	};
	const settle = (after: ConfirmedSession) =>
		reconcileDraft(rebaseDraft(draft, before, after), after);
	expect(settle(shown(2, "Work", "Call Sam"))).toMatchObject({
		text: "Call Sam tomorrow",
		detached: false,
		source: { revision: 2 },
	});
	expect(settle(shown(2, "Todo", "Call Sam", "Water plants"))).toMatchObject({
		detached: false,
		source: { revision: 2 },
	});
	// An identical line may have been inserted above the edited one.
	expect(settle(shown(2, "Todo", "Call Sam", "Call Sam"))).toMatchObject({ detached: true });
	expect(settle(shown(2, "Work", "Call Alex"))).toMatchObject({
		text: "Call Sam tomorrow",
		detached: true,
	});
});
