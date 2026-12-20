import { Effect } from "effect";
import { Identity } from "./identity";
import { setTodoCompletionLine } from "./complete-todo";
import { recurringCompletion, generationMarker } from "./recurrence";
import { replaceTodoLines } from "./replace-todo-lines";
import { deleteTodoLine, deleteTodoLines } from "./delete-todo";
import { appendTodoLine, createTodoLine } from "./create-todo";
import { parseTodoFile, parseTodoLine } from "./todo-file";
import { attempt, readContents } from "./operation";
import type { SessionState } from "./session";
import { createTodoMutations } from "./todo-mutation";
import { newTodoLine, replaceRawTodoLine } from "./raw-todo-line";
import { bulkCompleteTodos } from "./bulk-complete-todos";
import { reorderBoardColumn, setMetadataToken } from "./board-order";
import {
	createTodoRequestSchema,
	editTodoRequestSchema,
	reorderTodoRequestSchema,
	moveTodoOnBoardRequestSchema,
	reorderTodosOnBoardRequestSchema,
	setTodoCompletionRequestSchema,
	bulkSetTodoCompletionRequestSchema,
	bulkDeleteTodosRequestSchema,
	undoTodoRequestSchema,
	appendTodoLineRequestSchema,
	editTodoLineRequestSchema,
	type DesktopRequest,
} from "@tuxedo/contracts";

export function createTodoOperations(state: SessionState) {
	const { context, conflict, commit, mutateTodo, mutateTodoFile } = createTodoMutations(state);
	return {
		moveTodoOnBoard: (request: DesktopRequest<"moveTodoOnBoard">) =>
			Effect.gen(function* () {
				const parsed = moveTodoOnBoardRequestSchema.safeParse(request);
				if (!parsed.success) return { status: "rejected" as const, message: "Invalid board move." };
				const { column, ...target } = parsed.data;
				const identity = yield* Identity;
				const label = column === "done" ? "Undo completion" : "Undo move";
				return yield* mutateTodo(target, label, (contents, item) => {
					const today = new Date(identity.now());
					if (column === "done")
						return item.completed
							? contents
							: recurringCompletion(
									contents,
									item,
									setTodoCompletionLine(item, true, today),
									today
								);
					// Reopening keeps the item's content and only replaces its board assignment.
					const open = item.completed ? setTodoCompletionLine(item, false, today) : item.raw;
					const raw = setMetadataToken(open, "board", column);
					return replaceTodoLines(contents, [{ lineNumber: item.line_number, raw }]);
				});
			}),
		reorderTodosOnBoard: (request: DesktopRequest<"reorderTodosOnBoard">) =>
			Effect.gen(function* () {
				const parsed = reorderTodosOnBoardRequestSchema.safeParse(request);
				if (!parsed.success)
					return { status: "rejected" as const, message: "Invalid board reordering." };
				const input = parsed.data;
				return yield* mutateTodoFile(input, "Undo reordering", (contents, todoFile) =>
					reorderBoardColumn(
						contents,
						todoFile,
						input.column,
						input.targets.map((target) => target.lineNumber)
					)
				);
			}),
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
							.sort((a, b) => a - b)
							.map((lineNumber, index) => ({
								lineNumber,
								raw: byLine.get(input.lineNumbers[index])!,
							}))
					);
				});
			}),
		createTodo: (request: DesktopRequest<"createTodo">) =>
			Effect.gen(function* () {
				const input = yield* attempt(() => createTodoRequestSchema.parse(request));
				const identity = yield* Identity;
				return yield* mutateTodoFile(input, "Undo creation", (contents) =>
					appendTodoLine(contents, createTodoLine(input, new Date(identity.now())))
				);
			}),
		editTodo: (request: DesktopRequest<"editTodo">) =>
			Effect.gen(function* () {
				const parsed = editTodoRequestSchema.safeParse(request);
				if (!parsed.success)
					return { status: "rejected" as const, message: "Invalid Todo-item edit." };
				const input = parsed.data;
				const { scope, revision, workspaceId, lineNumber, expectedRaw } = input;
				const identity = yield* Identity;
				const today = new Date(identity.now());
				return yield* mutateTodo(
					{ scope, revision, workspaceId, lineNumber, expectedRaw },
					"Undo edit",
					(contents, item) => {
						if (input.completed && item.completion_date && !input.completionDate)
							throw Error("Choose a Completion date for a completed Todo item.");
						const metadata = (input.metadata ?? []).filter(
							(token) => !token.startsWith(`${generationMarker}:`)
						);
						if (Object.hasOwn(item.metadata, generationMarker))
							metadata.push(
								...item.edit.metadata.filter((token) => token.startsWith(`${generationMarker}:`))
							);
						const saved = { ...input, metadata };
						const raw =
							input.completed && input.priority
								? [
										"x",
										input.completionDate,
										createTodoLine({ ...saved, completed: false, completionDate: null }, today),
									]
										.filter(Boolean)
										.join(" ")
								: createTodoLine(saved, today);
						return input.completed && !item.completed
							? recurringCompletion(contents, item, raw, today, input.priority ?? null)
							: replaceTodoLines(contents, [{ lineNumber: item.line_number, raw }]);
					}
				);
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
		editTodoLine: (request: DesktopRequest<"editTodoLine">) =>
			Effect.gen(function* () {
				const { raw, ...target } = yield* attempt(() => editTodoLineRequestSchema.parse(request));
				const today = new Date((yield* Identity).now());
				return yield* mutateTodo(
					target,
					"Undo edit",
					(contents, item) => replaceRawTodoLine(contents, item, raw, today),
					true
				);
			}),
	};
}
