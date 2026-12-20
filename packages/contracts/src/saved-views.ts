import * as Schema from "effect/Schema";
import { effectValidator } from "./effect-validation";
import { TodoPriority, TodoTag } from "./todo-creation";
import { Rejected, UUID } from "./workspace";

export const SavedViewName = Schema.NonEmptyString.check(Schema.isTrimmed());
export const SavedViewNameForm = Schema.Struct({ name: Schema.mutableKey(SavedViewName) });
export const SavedViewFilters = Schema.Struct({
	status: Schema.Literals(["all", "open", "completed"]),
	search: Schema.String,
	project: Schema.NullOr(TodoTag),
	context: Schema.NullOr(TodoTag),
	priority: Schema.NullOr(TodoPriority),
	due: Schema.NullOr(Schema.Literals(["overdue", "today", "upcoming", "none", "invalid"])),
}).check(
	Schema.makeFilter((value) =>
		value.status === "completed" && (value.due !== null || value.priority !== null)
			? "Completed views cannot filter by Due date or Priority."
			: undefined
	)
);
const SavedViewSchema = Schema.Struct({
	id: UUID,
	workspace_id: UUID,
	name: SavedViewName,
	filters: SavedViewFilters,
});
export type SavedView = typeof SavedViewSchema.Type;
export type SavedViewFilterValues = typeof SavedViewFilters.Type;
export const savedViewsFileSchema = effectValidator(
	Schema.Struct({
		version: Schema.Literal(1),
		views: Schema.Array(SavedViewSchema),
	}).check(
		Schema.makeFilter((file) => {
			const ids = file.views.map((view) => view.id);
			const names = file.views.map((view) =>
				JSON.stringify([view.workspace_id, view.name.toLowerCase()])
			);
			return new Set(ids).size !== ids.length || new Set(names).size !== names.length
				? "Duplicate saved view."
				: undefined;
		})
	)
);
export const savedViewsOutcomeSchema = effectValidator(
	Schema.Union([
		Schema.Struct({
			status: Schema.Literal("applied"),
			workspaceId: UUID,
			views: Schema.Array(SavedViewSchema),
		}).check(
			Schema.makeFilter((value) =>
				value.views.some((view) => view.workspace_id !== value.workspaceId)
					? "Saved views must belong to the requested Workspace"
					: undefined
			)
		),
		Rejected,
	])
);
export const saveViewRequestSchema = effectValidator(
	Schema.Struct({ workspaceId: UUID, name: SavedViewName, filters: SavedViewFilters })
);
export const deleteViewRequestSchema = effectValidator(
	Schema.Struct({ workspaceId: UUID, viewId: UUID })
);
