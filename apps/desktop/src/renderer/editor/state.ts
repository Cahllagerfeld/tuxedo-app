import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import { ItemTarget, ScheduleField } from "../reader/state";
import type { Suggestion } from "./autocomplete";

export const EditorAction = UiSchema.TaggedEnum({
	ChangedText: { text: Schema.String, caret: Schema.NullOr(Schema.Number) },
	MovedCaret: { caret: Schema.NullOr(Schema.Number) },
	Scrolled: { left: Schema.Number },
	HighlightedSuggestion: { index: Schema.Number },
	AcceptedSuggestion: { suggestion: Schema.String },
	DismissedSuggestions: {},
	StartedEdit: { target: ItemTarget },
	Submitted: {},
	Discarded: {},
	InvalidInput: { message: Schema.String },
	Deleted: { target: ItemTarget },
	DeletedSelection: {},
	SetSelectionCompletion: { completed: Schema.Boolean },
	Moved: { target: ItemTarget, direction: Schema.Literals(["up", "down"]) },
	/** Sets or clears (`null`) one open item's `due:` or `t:` date, as `YYYY-MM-DD`. */
	Scheduled: { target: ItemTarget, field: ScheduleField, date: Schema.NullOr(Schema.String) },
});
export type EditorAction = typeof EditorAction.Type;

export const DraftSource = Schema.Struct({
	scope: Schema.String,
	revision: Schema.Number,
	/** Both are null before the first Workspace exists. */
	workspaceId: Schema.NullOr(Schema.String),
	path: Schema.NullOr(Schema.String),
});
export type DraftSource = typeof DraftSource.Type;

export const Completion = Schema.Struct({
	caret: Schema.Number,
	highlighted: Schema.Number,
	/** The arrow keys moved the highlight, so it is a choice and not only the first match. */
	chosen: Schema.Boolean,
});
export type Completion = typeof Completion.Type;

export const Draft = Schema.Struct({
	target: Schema.NullOr(ItemTarget),
	text: Schema.String,
	error: Schema.NullOr(Schema.String),
	detached: Schema.Boolean,
	source: DraftSource,
	submitted: Schema.NullOr(Schema.Number),
	completion: Schema.NullOr(Completion),
	/** The field's horizontal scroll, for aligning suggestions with the token. */
	scroll: Schema.Number,
});
export type Draft = typeof Draft.Type;

export type EditorOptions<M> = {
	readonly draft: {
		readonly target: ItemTarget | null;
		readonly text: string;
		readonly error: string | null;
		readonly detached: boolean;
		readonly scroll: number;
	} | null;
	readonly completing: boolean;
	readonly suggestions: readonly Suggestion[];
	readonly tokenStart: number;
	readonly highlighted: number;
	/** Enter takes the highlighted suggestion instead of saving. */
	readonly enterAccepts: boolean;
	readonly saving: boolean;
	readonly canSubmit: boolean;
	readonly send: (action: EditorAction) => M;
};
