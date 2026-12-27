import { Effect } from "effect";

import {
	reorderTodoRequestSchema,
	setTodoCompletionRequestSchema,
	bulkSetTodoCompletionRequestSchema,
	bulkDeleteTodosRequestSchema,
	undoTodoRequestSchema,
	appendTodoLineRequestSchema,
	quickAddLineRequestSchema,
	todoLineEditRequestSchema,
	type DesktopRequest,
} from "@tuxedo/contracts";

import { bulkCompleteTodos } from "./bulk-complete-todos";
import { setTodoCompletionLine } from "./complete-todo";
import { deleteTodoLine, deleteTodoLines } from "./delete-todo";
import { Identity } from "./identity";
import { attempt, readContents } from "./operation";
import { appendTodoLine, newTodoLine, replaceRawTodoLine } from "./raw-todo-line";
import { recurringCompletion } from "./recurrence";
import { replaceTodoLines } from "./replace-todo-lines";
import { scheduledTodoLine } from "./schedule-todo";
import type { SessionState } from "./session";
import { parseTodoFile, parseTodoLine } from "./todo-file";
import { createTodoMutations } from "./todo-mutation";

export function createTodoOperations(state: SessionState) {
	const { context, conflict, commit, mutateTodo, mutateTodoFile, appendToTodoFile } =
		createTodoMutations(state);
	return {
		undoTodo: (request: DesktopRequest<"undoTodo">) =>
			Effect.gen(function* () {
				const input = yield* attempt(() => undoTodoRequestSchema.parse(request));
				const { previous, workspace } = yield* context(input);
				const undo = state.undo;
				if (!undo) return { status: "rejected" as const, message: "There is no change to undo." };
				const contents = yield* readContents(workspace.todo_path);
				if (contents !== state.todoContents)
					return conflict(
						previous.session,
						input.workspaceId,
						parseTodoFile(workspace.todo_path, contents),
						contents,
						"The Todo file changed on disk. Undo is no longer available.",
						null
					);
				return yield* commit(
					previous.session,
					input.workspaceId,
					workspace.todo_path,
					contents,
					undo.contents,
					null
				);
			}),
		reorderTodo: (request: DesktopRequest<"reorderTodo">) =>
			Effect.gen(function* () {
				const input = yield* attempt(() => reorderTodoRequestSchema.parse(request));
				return yield* mutateTodoFile(input, "Undo reordering", (contents, todoFile) => {
					const byLine = new Map(todoFile.items.map((item) => [item.line_number, item.raw]));
					if (input.lineNumbers.some((line) => !byLine.has(line)))
						throw Error("Invalid Todo item position.");
					return replaceTodoLines(
						contents,
						[...input.lineNumbers]
							.toSorted((a, b) => a - b)
							.map((lineNumber, index) => ({
								lineNumber,
								raw: byLine.get(input.lineNumbers[index])!,
							}))
					);
				});
			}),
		deleteTodo: (request: DesktopRequest<"deleteTodo">) =>
			mutateTodo(request, "Undo deletion", (contents) =>
				deleteTodoLine(contents, request.lineNumber)
			),
		setTodoCompletion: (request: DesktopRequest<"setTodoCompletion">) =>
			Effect.gen(function* () {
				const parsed = setTodoCompletionRequestSchema.safeParse(request);
				if (!parsed.success)
					return { status: "rejected" as const, message: "Invalid completion request." };
				const { completed, ...target } = parsed.data;
				const identity = yield* Identity;
				return yield* mutateTodo(
					target,
					completed ? "Undo completion" : "Undo uncompletion",
					(contents, item) => {
						const today = new Date(identity.now());
						const raw = setTodoCompletionLine(item, completed, today);
						return completed
							? recurringCompletion(contents, item, raw, today)
							: replaceTodoLines(contents, [{ lineNumber: item.line_number, raw }]);
					}
				);
			}),
		bulkDeleteTodos: (request: DesktopRequest<"bulkDeleteTodos">) =>
			Effect.gen(function* () {
				const parsed = bulkDeleteTodosRequestSchema.safeParse(request);
				if (!parsed.success)
					return { status: "rejected" as const, message: "Invalid bulk deletion request." };
				const input = parsed.data;
				if (
					input.targets.some((target) => {
						const expected = parseTodoLine(target.expectedRaw);
						return expected.items.length !== 1 || expected.skipped.length !== 0;
					})
				)
					return { status: "rejected" as const, message: "Invalid Todo item target." };
				return yield* mutateTodoFile(input, "Undo deletion", (contents) =>
					deleteTodoLines(
						contents,
						input.targets.map((target) => target.lineNumber)
					)
				);
			}),
		bulkSetTodoCompletion: (request: DesktopRequest<"bulkSetTodoCompletion">) =>
			Effect.gen(function* () {
				const parsed = bulkSetTodoCompletionRequestSchema.safeParse(request);
				if (!parsed.success)
					return { status: "rejected" as const, message: "Invalid bulk completion request." };
				const input = parsed.data;
				const identity = yield* Identity;
				const today = new Date(identity.now());
				return yield* mutateTodoFile(
					input,
					input.completed ? "Undo completion" : "Undo uncompletion",
					(contents, current) =>
						bulkCompleteTodos(contents, current, input.targets, input.completed, today)
				);
			}),
		appendTodoLine: (request: DesktopRequest<"appendTodoLine">) =>
			Effect.gen(function* () {
				const { raw, ...input } = yield* attempt(() => appendTodoLineRequestSchema.parse(request));
				const today = new Date((yield* Identity).now());
				const line = yield* attempt(() => newTodoLine(raw, today));
				return yield* mutateTodoFile(input, "Undo creation", (contents) =>
					appendTodoLine(contents, line)
				);
			}),
		// Typed outside the List, so it appends to the current file whatever else changed it.
		quickAddLine: (request: DesktopRequest<"quickAddLine">) =>
			Effect.gen(function* () {
				const { raw, workspaceId } = yield* attempt(() => quickAddLineRequestSchema.parse(request));
				const today = new Date((yield* Identity).now());
				const line = yield* attempt(() => newTodoLine(raw, today));
				const { scope, revision } = yield* state.read;
				return yield* appendToTodoFile(
					{ scope, revision, workspaceId },
					"Undo creation",
					(contents) => appendTodoLine(contents, line)
				);
			}),
		editTodoLine: (request: DesktopRequest<"editTodoLine">) =>
			Effect.gen(function* () {
				const input = yield* attempt(() => todoLineEditRequestSchema.parse(request));
				const { scope, revision, workspaceId, lineNumber, expectedRaw } = input;
				const today = new Date((yield* Identity).now());
				return yield* mutateTodo(
					{ scope, revision, workspaceId, lineNumber, expectedRaw },
					"Undo edit",
					(contents, item) =>
						replaceRawTodoLine(
							contents,
							item,
							"raw" in input
								? input.raw
								: scheduledTodoLine(item, input.schedule.field, input.schedule.date),
							today
						),
					true
				);
			}),
	};
}
