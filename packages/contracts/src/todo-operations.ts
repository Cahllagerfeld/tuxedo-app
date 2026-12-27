import * as Schema from "effect/Schema";

import { effectValidator } from "./effect-validation";
import { RawTodoLine, TodoDate, TodoFileSchema, TodoItemSchema } from "./todo";
import { Rejected, Revision, sessionTarget, UndoLabel, UUID } from "./workspace";

const TodoMutationRequest = Schema.Struct({
	...sessionTarget,
	lineNumber: TodoItemSchema.fields.line_number,
	expectedRaw: Schema.String,
});
export const todoMutationRequestSchema = effectValidator(TodoMutationRequest);
export const appendTodoLineRequestSchema = effectValidator(
	Schema.Struct({ ...sessionTarget, raw: RawTodoLine })
);
// Sent from outside the List, so it names the Workspace it was typed for but no displayed revision.
export const quickAddLineRequestSchema = effectValidator(
	Schema.Struct({ workspaceId: UUID, raw: RawTodoLine })
);
const EditTodoLineRequest = Schema.Struct({ ...TodoMutationRequest.fields, raw: RawTodoLine });
export const editTodoLineRequestSchema = effectValidator(EditTodoLineRequest);
// Sets or clears one item's effective `due:` or `t:`; the backend derives the Raw line.
const ScheduleTodoLineRequest = Schema.Struct({
	...TodoMutationRequest.fields,
	schedule: Schema.Struct({ field: Schema.Literals(["due", "t"]), date: Schema.NullOr(TodoDate) }),
});
export const scheduleTodoLineRequestSchema = effectValidator(ScheduleTodoLineRequest);
export const todoLineEditRequestSchema = effectValidator(
	Schema.Union([EditTodoLineRequest, ScheduleTodoLineRequest])
);
const ConfirmedTodoSchema = Schema.Struct({
	scope: Schema.mutableKey(UUID),
	revision: Schema.mutableKey(Revision),
	workspaceId: Schema.mutableKey(UUID),
	undoLabel: Schema.optional(UndoLabel),
	todo_file: TodoFileSchema,
});
export const undoTodoRequestSchema = effectValidator(Schema.Struct(sessionTarget));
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
	...sessionTarget,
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
		...sessionTarget,
		lineNumbers: Schema.mutable(Schema.Array(TodoMutationRequest.fields.lineNumber)).check(
			Schema.isMinLength(2),
			Schema.makeFilter((values) =>
				new Set(values).size === values.length ? undefined : "Todo item positions must be unique"
			)
		),
	})
);
