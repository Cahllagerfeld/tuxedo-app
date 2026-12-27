import { Buffer } from "node:buffer";

import { Data, Effect } from "effect";
import { FileSystem } from "effect/FileSystem";

import {
	todoMutationRequestSchema,
	type UndoLabel,
	type DesktopRequest,
	type DesktopResponse,
	type TodoFile,
	type ConfirmedSession,
} from "@tuxedo/contracts";

import { atomicWrite } from "./atomic-write";
import { Identity } from "./identity";
import { attempt, readContents, OperationFailure, type OperationError } from "./operation";
import type { SessionState, UndoChange } from "./session";
import { parseTodoFile, parseTodoLine, splitByteOrderMark } from "./todo-file";
import { WorkspaceCatalogue } from "./workspace-catalogue";

type ReadySession = Extract<ConfirmedSession["session"], { status: "ready" }>;
type TodoOutcome = DesktopResponse<"appendTodoLine">;
type TodoTransformResult = string | { contents: string; notice?: string };
type TodoIdentity = Pick<DesktopRequest<"appendTodoLine">, "scope" | "revision" | "workspaceId">;
type TodoEffect = Effect.Effect<
	TodoOutcome,
	OperationError,
	FileSystem | Identity | WorkspaceCatalogue
>;

class TodoFileChanged extends Data.TaggedError("TodoFileChanged") {}

const unchangedOnDisk = (path: string, expected: string) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem;
		if (Buffer.compare(yield* fs.readFile(path), Buffer.from(expected, "utf8")) !== 0)
			return yield* new TodoFileChanged();
	});

const transformBody = (contents: string, transform: (body: string) => TodoTransformResult) =>
	attempt(() => {
		const { bom, body } = splitByteOrderMark(contents);
		const transformed = transform(body);
		return typeof transformed === "string"
			? { contents: bom + transformed }
			: { ...transformed, contents: bom + transformed.contents };
	});

export function createTodoMutations(state: SessionState) {
	const confirmTodo = (
		previous: ReadySession,
		workspaceId: string,
		todo_file: TodoFile,
		contents: string,
		undo?: UndoChange | null
	) => {
		const next = state.accept(
			{ session: { ...previous, todo_file }, todoContents: contents },
			undo
		);
		return {
			scope: next.scope,
			revision: next.revision,
			workspaceId,
			todo_file,
			...(next.undoLabel ? { undoLabel: next.undoLabel } : {}),
		};
	};
	const context = (target: TodoIdentity) =>
		Effect.gen(function* () {
			const previous = yield* state.read;
			if (
				previous.scope !== target.scope ||
				previous.revision !== target.revision ||
				previous.session.status !== "ready" ||
				previous.session.catalogue.active_workspace_id !== target.workspaceId
			)
				return yield* new OperationFailure({
					message: "The Workspace session changed. Try again with its current Todo file.",
				});
			const store = yield* WorkspaceCatalogue;
			const catalogue = yield* store.read;
			const workspace = catalogue.workspaces.find(
				(workspace) => workspace.id === target.workspaceId
			);
			if (
				catalogue.active_workspace_id !== target.workspaceId ||
				!workspace ||
				workspace.todo_path !== previous.session.todo_file.path
			)
				return yield* new OperationFailure({ message: "The Active workspace changed." });
			return { previous: { ...previous, session: previous.session }, workspace };
		});
	const conflict = (
		previous: ReadySession,
		workspaceId: string,
		todo_file: TodoFile,
		contents: string,
		message: string,
		undo?: null
	) => ({
		status: "conflict" as const,
		message,
		confirmed: confirmTodo(previous, workspaceId, todo_file, contents, undo),
	});
	const commit = (
		previous: ReadySession,
		workspaceId: string,
		path: string,
		expected: string,
		contents: string,
		undo: UndoChange | null,
		notice?: string
	): TodoEffect =>
		Effect.gen(function* () {
			const fs = yield* FileSystem;
			const todo_file = parseTodoFile(path, contents);
			const { mode } = yield* fs.stat(path);
			yield* atomicWrite(path, contents, mode, unchangedOnDisk(path, expected));
			return {
				status: "applied" as const,
				confirmed: confirmTodo(previous, workspaceId, todo_file, contents, undo),
				...(notice ? { notice } : {}),
			};
		}).pipe(
			Effect.catchTag("TodoFileChanged", () =>
				readContents(path).pipe(
					Effect.map((current) =>
						conflict(
							previous,
							workspaceId,
							parseTodoFile(path, current),
							current,
							"The Todo file changed on disk while saving. Review its current contents."
						)
					)
				)
			),
			Effect.uninterruptible
		);
	const mutateTodo = (
		request: DesktopRequest<"deleteTodo">,
		label: UndoLabel,
		transform: (contents: string, item: TodoFile["items"][number]) => TodoTransformResult,
		exact = false
	): TodoEffect =>
		Effect.gen(function* () {
			const input = yield* attempt(() => todoMutationRequestSchema.parse(request));
			const { previous, workspace } = yield* context(input);
			const expected = parseTodoLine(input.expectedRaw);
			if (expected.items.length !== 1 || expected.skipped.length || /\n/.test(input.expectedRaw))
				return yield* new OperationFailure({ message: "Invalid Todo item target." });
			const contents = yield* readContents(workspace.todo_path);
			const current = parseTodoFile(workspace.todo_path, contents);
			const item = current.items.find((item) => item.line_number === input.lineNumber);
			const fileChanged = exact && contents !== state.todoContents;
			if (fileChanged || !item || item.raw !== input.expectedRaw)
				return conflict(
					previous.session,
					input.workspaceId,
					current,
					contents,
					`The Todo ${fileChanged ? "file" : "item"} changed on disk. Review its current contents.`
				);
			const result = yield* transformBody(contents, (body) => transform(body, item));
			if (result.contents === contents)
				return {
					status: "applied",
					confirmed: confirmTodo(previous.session, input.workspaceId, current, contents),
				};
			return yield* commit(
				previous.session,
				input.workspaceId,
				workspace.todo_path,
				contents,
				result.contents,
				{ contents, label },
				result.notice
			);
		});
	const mutateTodoFile = (
		input:
			| TodoIdentity
			| DesktopRequest<"bulkSetTodoCompletion">
			| DesktopRequest<"bulkDeleteTodos">,
		label: UndoLabel,
		transform: (contents: string, todoFile: TodoFile) => TodoTransformResult
	): TodoEffect =>
		Effect.gen(function* () {
			const { previous, workspace } = yield* context(input);
			const contents = yield* readContents(workspace.todo_path);
			const current = parseTodoFile(workspace.todo_path, contents);
			const conflicts =
				"targets" in input
					? input.targets.some(
							(target) =>
								current.items.find((item) => item.line_number === target.lineNumber)?.raw !==
								target.expectedRaw
						)
					: contents !== state.todoContents;
			if (conflicts)
				return conflict(
					previous.session,
					input.workspaceId,
					current,
					contents,
					"The Todo file changed on disk. Review its current contents."
				);
			const result = yield* transformBody(contents, (body) => transform(body, current));
			if (result.contents === contents)
				return {
					status: "applied",
					confirmed: {
						scope: previous.scope,
						revision: previous.revision,
						workspaceId: input.workspaceId,
						...(previous.undoLabel ? { undoLabel: previous.undoLabel } : {}),
						todo_file: current,
					},
					...(result.notice ? { notice: result.notice } : {}),
				};
			return yield* commit(
				previous.session,
				input.workspaceId,
				workspace.todo_path,
				contents,
				result.contents,
				{ contents, label },
				result.notice
			);
		});
	const appendToTodoFile = (
		input: TodoIdentity,
		label: UndoLabel,
		transform: (contents: string) => string
	): TodoEffect =>
		Effect.gen(function* () {
			const { previous, workspace } = yield* context(input);
			const contents = yield* readContents(workspace.todo_path);
			const result = yield* transformBody(contents, transform);
			return yield* commit(
				previous.session,
				input.workspaceId,
				workspace.todo_path,
				contents,
				result.contents,
				{ contents, label }
			);
		});
	return { context, conflict, commit, mutateTodo, mutateTodoFile, appendToTodoFile };
}
