import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import { effectValidator } from "./effect-validation";
import { TodoCreationRequest, TodoDate } from "./todo-creation";
import { TodoFileSchema } from "./todo";

export const UUID = TodoCreationRequest.fields.scope;
export const Revision = TodoCreationRequest.fields.revision;
const WorkspaceColor = Schema.Literals([
	"blue",
	"green",
	"amber",
	"red",
	"violet",
	"pink",
	"cyan",
	"orange",
]);
export const TodoPath = Schema.String.check(
	Schema.makeFilter((value) =>
		value.trim().length > 0 ? undefined : "Choose the exact Todo file for this workspace."
	)
);
const WorkspaceName = Schema.String.pipe(
	Schema.decodeTo(
		Schema.String.check(
			Schema.makeFilter((value) => (value.length > 0 ? undefined : "Enter a workspace name."))
		),
		{ decode: SchemaGetter.trim(), encode: SchemaGetter.passthrough() }
	)
);
const CreatedAt = Schema.String.check(
	Schema.makeFilter((value) =>
		/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/u.test(
			value
		) && Schema.is(TodoDate)(value.slice(0, 10))
			? undefined
			: "Use an ISO datetime with a timezone."
	)
);
const TodoSortOrder = Schema.Literals(["file", "due"]);
export type TodoSortOrder = typeof TodoSortOrder.Type;
const WorkspaceSchema = Schema.Struct({
	id: UUID,
	name: Schema.NonEmptyString.check(Schema.isTrimmed()),
	color: WorkspaceColor,
	todo_path: TodoPath,
	created_at: CreatedAt,
	sort_order: Schema.optional(TodoSortOrder),
	show_deferred: Schema.optional(Schema.Boolean),
});
const CatalogueSchema = Schema.Struct({
	version: Schema.Literal(1),
	active_workspace_id: Schema.NullOr(UUID),
	workspaces: Schema.mutable(Schema.Array(WorkspaceSchema)),
}).check(
	Schema.makeFilter((catalogue) => {
		const issues: string[] = [];
		for (const field of ["id", "name", "todo_path"] as const) {
			const values = catalogue.workspaces.map((workspace) =>
				field === "name" ? workspace.name.toLowerCase() : workspace[field]
			);
			if (new Set(values).size !== values.length) issues.push(`Duplicate Workspace ${field}`);
		}
		if (
			catalogue.active_workspace_id !== null &&
			!catalogue.workspaces.some((w) => w.id === catalogue.active_workspace_id)
		)
			issues.push("Active workspace is missing");
		return issues;
	})
);
export const workspaceSchema = effectValidator(WorkspaceSchema);
export const catalogueSchema = effectValidator(CatalogueSchema);
export type Catalogue = typeof CatalogueSchema.Type;
export const WorkspaceCreationRequest = Schema.Struct({
	name: Schema.mutableKey(WorkspaceName),
	color: Schema.mutableKey(WorkspaceColor),
	todoPath: Schema.mutableKey(TodoPath),
	creationToken: Schema.mutableKey(Schema.optional(UUID)),
});
export const createWorkspaceRequestSchema = effectValidator(WorkspaceCreationRequest);
const SessionSchema = Schema.Union([
	Schema.Struct({
		status: Schema.Literal("ready"),
		catalogue: CatalogueSchema,
		todo_file: TodoFileSchema,
	}),
	Schema.Struct({
		status: Schema.Literal("empty"),
		catalogue: CatalogueSchema,
		warning: Schema.NullOr(Schema.String),
	}),
	Schema.Struct({ status: Schema.Literal("unavailable"), error: Schema.NonEmptyString }),
]).check(
	Schema.makeFilter((session) => {
		if (session.status !== "ready") return;
		const active = session.catalogue.workspaces.find(
			(w) => w.id === session.catalogue.active_workspace_id
		);
		return !active || active.todo_path !== session.todo_file.path
			? "Loaded Todo file must belong to the Active workspace"
			: undefined;
	})
);
export const sessionSchema = effectValidator(SessionSchema);
export const UndoLabel = Schema.Literals([
	"Undo creation",
	"Undo edit",
	"Undo completion",
	"Undo uncompletion",
	"Undo deletion",
	"Undo reordering",
	"Undo move",
]);
export type UndoLabel = typeof UndoLabel.Type;
const ConfirmedSessionSchema = Schema.Struct({
	scope: UUID,
	revision: Revision,
	undoLabel: Schema.optional(UndoLabel),
	session: SessionSchema,
});
export const confirmedSessionSchema = effectValidator(ConfirmedSessionSchema);
export type ConfirmedSession = typeof ConfirmedSessionSchema.Type;
export const Rejected = Schema.Struct({
	status: Schema.Literal("rejected"),
	message: Schema.NonEmptyString,
});
export const sessionOutcomeSchema = effectValidator(
	Schema.Union([
		Schema.Struct({ status: Schema.Literal("applied"), confirmed: ConfirmedSessionSchema }),
		Rejected,
	])
);
export const switchWorkspaceRequestSchema = effectValidator(Schema.Struct({ workspaceId: UUID }));
export const deleteWorkspaceRequestSchema = switchWorkspaceRequestSchema;
export const workspaceReadSchema = effectValidator(
	Schema.Union([
		Schema.Struct({
			status: Schema.Literal("ready"),
			workspace: WorkspaceSchema,
			todo_file: TodoFileSchema,
			confirmation: Schema.NullOr(
				Schema.Struct({
					scope: UUID,
					revision: Revision,
					undoLabel: Schema.optional(UndoLabel),
				})
			),
		}).check(
			Schema.makeFilter((value) =>
				value.workspace.todo_path === value.todo_file.path
					? undefined
					: "Todo file must belong to the requested Workspace"
			)
		),
		Rejected,
	])
);
export type WorkspaceRead = ReturnType<typeof workspaceReadSchema.parse>;
export const setWorkspaceSortOrderRequestSchema = effectValidator(
	Schema.Struct({ scope: UUID, revision: Revision, workspaceId: UUID, sortOrder: TodoSortOrder })
);
export const setWorkspaceShowDeferredRequestSchema = effectValidator(
	Schema.Struct({
		scope: UUID,
		revision: Revision,
		workspaceId: UUID,
		showDeferred: Schema.Boolean,
	})
);
