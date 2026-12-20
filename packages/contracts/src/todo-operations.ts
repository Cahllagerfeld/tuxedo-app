import * as Schema from "effect/Schema";
import { effectValidator } from "./effect-validation";
import { TodoFileSchema, TodoItemSchema } from "./todo";
import { Rejected, Revision, UndoLabel, UUID } from "./workspace";

const TodoMutationRequest = Schema.Struct({
	scope: UUID,
	revision: Revision,
	workspaceId: UUID,
	lineNumber: TodoItemSchema.fields.line_number,
	expectedRaw: Schema.String,
});
export const todoMutationRequestSchema = effectValidator(TodoMutationRequest);
const RawTodoLine = Schema.String.check(
	Schema.makeFilter((value) =>
		/[\r\n]/u.test(value)
			? "Enter one line without line breaks."
			: /^\p{White_Space}*$/u.test(value)
				? "Enter a Todo item."
				: undefined
	)
);
export const appendTodoLineRequestSchema = effectValidator(
	Schema.Struct({ scope: UUID, revision: Revision, workspaceId: UUID, raw: RawTodoLine })
);
export const editTodoLineRequestSchema = effectValidator(
	Schema.Struct({ ...TodoMutationRequest.fields, raw: RawTodoLine })
);
const ConfirmedTodoSchema = Schema.Struct({
	scope: Schema.mutableKey(UUID),
	revision: Schema.mutableKey(Revision),
	workspaceId: Schema.mutableKey(UUID),
	undoLabel: Schema.optional(UndoLabel),
	todo_file: TodoFileSchema,
});
export const undoTodoRequestSchema = effectValidator(
	Schema.Struct({ scope: UUID, revision: Revision, workspaceId: UUID })
);
export type ConfirmedTodo = typeof ConfirmedTodoSchema.Type;
export const todoOutcomeSchema = effectValidator(
	Schema.Union([
		Schema.Struct({
			status: Schema.Literal("applied"),
			confirmed: ConfirmedTodoSchema,
			notice: Schema.optional(Schema.NonEmptyString),
		}),
		Schema.Struct({
			status: Schema.Literal("conflict"),
			confirmed: ConfirmedTodoSchema,
			message: Schema.NonEmptyString,
		}),
		Rejected,
	])
);
export const setTodoCompletionRequestSchema = effectValidator(
	Schema.Struct({ ...TodoMutationRequest.fields, completed: Schema.Boolean })
);
const TodoMutationTarget = Schema.Struct({
	lineNumber: TodoMutationRequest.fields.lineNumber,
	expectedRaw: TodoMutationRequest.fields.expectedRaw,
});
const BulkTodoMutationRequest = Schema.Struct({
	scope: UUID,
	revision: Revision,
	workspaceId: UUID,
	targets: Schema.mutable(Schema.Array(TodoMutationTarget)).check(
		Schema.isMinLength(1),
		Schema.makeFilter((targets) => {
			const lines = targets.map((target) => target.lineNumber);
			return new Set(lines).size !== lines.length
				? "Todo item positions must be unique"
				: undefined;
		})
	),
});
export const bulkSetTodoCompletionRequestSchema = effectValidator(
	Schema.Struct({ ...BulkTodoMutationRequest.fields, completed: Schema.Boolean })
);
export const bulkDeleteTodosRequestSchema = effectValidator(
	BulkTodoMutationRequest.check(
		Schema.makeFilter((input) =>
			input.targets.some(
				(target) =>
					/^\p{White_Space}*$/u.test(target.expectedRaw) || target.expectedRaw.includes("\n")
			)
				? "Expected Todo-item content must be one nonempty line"
				: undefined
		)
	)
);
export const reorderTodoRequestSchema = effectValidator(
	Schema.Struct({
		scope: UUID,
		revision: Revision,
		workspaceId: UUID,
		lineNumbers: Schema.mutable(Schema.Array(TodoMutationRequest.fields.lineNumber)).check(
			Schema.isMinLength(2),
			Schema.makeFilter((values) =>
				new Set(values).size === values.length ? undefined : "Todo item positions must be unique"
			)
		),
	})
);
