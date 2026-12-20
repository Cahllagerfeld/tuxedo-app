import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { ItemTarget } from "../reader/state";

export const EditorAction = UiSchema.TaggedEnum({
	ChangedText: { text: Schema.String },
	StartedEdit: { target: ItemTarget },
	Submitted: {},
	Discarded: {},
	InvalidInput: { message: Schema.String },
	Deleted: { target: ItemTarget },
	DeletedSelection: {},
	SetSelectionCompletion: { completed: Schema.Boolean },
	Moved: { target: ItemTarget, direction: Schema.Literals(["up", "down"]) },
});
export type EditorAction = typeof EditorAction.Type;

export const DraftSource = Schema.Struct({
	scope: Schema.String,
	revision: Schema.Number,
	workspaceId: Schema.String,
	path: Schema.String,
});
export type DraftSource = typeof DraftSource.Type;

export const Draft = Schema.Struct({
	target: Schema.NullOr(ItemTarget),
	text: Schema.String,
	error: Schema.NullOr(Schema.String),
	detached: Schema.Boolean,
	source: DraftSource,
	submitted: Schema.NullOr(Schema.Number),
});
export type Draft = typeof Draft.Type;

export type EditorOptions<M> = {
	readonly draft: {
		readonly target: ItemTarget | null;
		readonly text: string;
		readonly error: string | null;
		readonly detached: boolean;
	} | null;
	readonly saving: boolean;
	readonly canSubmit: boolean;
	readonly send: (action: EditorAction) => M;
};
