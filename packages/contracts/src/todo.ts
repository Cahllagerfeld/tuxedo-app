import * as Schema from "effect/Schema";

import { effectValidator } from "./effect-validation";

export const TodoTag = Schema.String.check(
	Schema.makeFilter((value) =>
		value.length > 0 && value === value.trim() && !/[\s\p{White_Space}]/u.test(value)
			? undefined
			: "Todo tags must be trimmed and must not contain whitespace"
	)
);
export const TodoDate = Schema.String.check(
	Schema.makeFilter((value) => {
		if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return "Use a valid date in YYYY-MM-DD format.";
		const date = new Date(value + "T00:00:00Z");
		return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
			? undefined
			: "Use a valid date in YYYY-MM-DD format.";
	})
);
export const TodoPriority = Schema.String.check(Schema.isPattern(/^[A-Z]$/u));
const TodoRepeatRule = Schema.String.check(Schema.isPattern(/^[1-9][0-9]*[dwmy]$/u));
export const todoDateSchema = effectValidator(TodoDate);
export const todoRepeatRuleSchema = effectValidator(TodoRepeatRule);

const LineNumber = Schema.Int.check(Schema.isGreaterThan(0));
export const TodoItemSchema = Schema.Struct({
	line_number: LineNumber,
	raw: Schema.String,
	completed: Schema.Boolean,
	priority: Schema.NullOr(TodoPriority),
	creation_date: Schema.NullOr(Schema.String),
	completion_date: Schema.NullOr(Schema.String),
	description: Schema.NonEmptyString,
	edit: Schema.Struct({
		description: Schema.String,
		metadata: Schema.mutable(Schema.Array(Schema.String)),
	}),
	projects: Schema.mutable(Schema.Array(Schema.String)),
	contexts: Schema.mutable(Schema.Array(Schema.String)),
	metadata: Schema.Record(Schema.String, Schema.String),
});
const SkippedLineSchema = Schema.Struct({
	line_number: LineNumber,
	raw: Schema.String,
	reason: Schema.NonEmptyString,
});
export const TodoFileSchema = Schema.Struct({
	path: Schema.NonEmptyString,
	items: Schema.mutable(Schema.Array(TodoItemSchema)),
	skipped: Schema.mutable(Schema.Array(SkippedLineSchema)),
});
export type TodoFile = typeof TodoFileSchema.Type;
export type TodoItem = typeof TodoItemSchema.Type;
export const RawTodoLine = Schema.String.check(
	Schema.makeFilter((value) =>
		/[\r\n]/u.test(value)
			? "Enter one line without line breaks."
			: /^\p{White_Space}*$/u.test(value)
				? "Enter a Todo item."
				: undefined
	)
);
