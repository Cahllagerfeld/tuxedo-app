import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import {
	EditWorkspaceRequest,
	SavedViewFilters,
	type ConfirmedSession,
	type DesktopResponse,
} from "@tuxedo/contracts";

import { Draft, EditorAction } from "./editor/state";
import { rebaseDraft, reconcileDraft } from "./editor/transitions";
import { reconcileReader } from "./reader/projection";
import {
	clearTargets,
	initialReader,
	ReaderAction,
	ReaderState,
	updateReader,
} from "./reader/state";
import {
	FileChoice,
	isStarting,
	type Answer,
	type Operation,
	type SavedViews,
	type StartLocation,
} from "./session";
import {
	initialWorkspace,
	updateWorkspace,
	WorkspaceAction,
	WorkspaceState,
	workspaceModal,
} from "./shell/workspace";

// Validated at the Desktop bridge.
const opaque = <A>() =>
	Schema.declare((value: unknown): value is A => typeof value === "object" && value !== null);
const Confirmed = opaque<ConfirmedSession>();
export const OperationSchema = opaque<Operation>();
const AnswerSchema = opaque<Answer>();
const Suggestion = opaque<NonNullable<DesktopResponse<"suggestTodoFile">>>();
const ViewsReply = opaque<DesktopResponse<"readSavedViews">>();

const Identity = Schema.Struct({
	scope: Schema.String,
	revision: Schema.Number,
	workspaceId: Schema.String,
});
export const ViewsKey = Schema.Struct({ workspaceId: Schema.String, request: Schema.Number });

export const GuardedIntent = UiSchema.TaggedEnum({
	Switch: { workspaceId: Schema.String },
	/** A null path asks for the file in a native dialog. */
	Open: { path: Schema.NullOr(Schema.String) },
	Create: {},
	Remove: { workspaceId: Schema.String },
});
export type GuardedIntent = typeof GuardedIntent.Type;

export const AppMessage = UiSchema.TaggedEnum({
	StartedListening: {},
	ObservedTodoFileChange: { scope: Schema.String, revision: Schema.Number },
	SucceededReadSession: { confirmed: Confirmed },
	FailedReadSession: { reason: Schema.String },
	ClickedRetry: {},
	ClickedRefresh: {},
	RequestedCompletion: {
		identity: Schema.NullOr(Identity),
		lineNumber: Schema.Number,
		expectedRaw: Schema.String,
		completed: Schema.Boolean,
	},
	RequestedUndo: { identity: Schema.NullOr(Identity) },
	RequestedSortOrder: {
		identity: Schema.NullOr(Identity),
		sortOrder: Schema.Literals(["file", "due"]),
	},
	RequestedShowDeferred: { identity: Schema.NullOr(Identity), showDeferred: Schema.Boolean },
	RequestedSwitch: { workspaceId: Schema.String },
	RequestedOpen: { path: Schema.NullOr(Schema.String) },
	RequestedCreate: {},
	RequestedEdit: { request: EditWorkspaceRequest },
	RequestedDelete: { workspaceId: Schema.String },
	RequestedFile: { choice: FileChoice },
	SucceededSuggestFile: { reply: Schema.NullOr(Suggestion) },
	RequestedSaveView: {
		workspaceId: Schema.NullOr(Schema.String),
		name: Schema.String,
		filters: SavedViewFilters,
	},
	RequestedDeleteView: { workspaceId: Schema.NullOr(Schema.String), viewId: Schema.String },
	ClickedRetryViews: {},
	AnsweredOperation: { answer: AnswerSchema },
	FailedOperation: { operation: OperationSchema, reason: Schema.String },
	SucceededReadSavedViews: { key: ViewsKey, reply: ViewsReply },
	FailedReadSavedViews: { key: ViewsKey, reason: Schema.String },
	ChangedWorkspace: { action: WorkspaceAction },
	ChangedReader: { action: ReaderAction },
	ChangedEditor: { action: EditorAction },
	PressedQuickAdd: {},
	ReturnedToDraft: {},
	DiscardedDraft: {},
	PressedSearchShortcut: {},
	DismissedNotice: {},
	ToggledSidebar: {},
	ToggledSidebarSheet: {},
	DismissedSidebarSheet: {},
	ChangedWindowWidth: { wide: Schema.Boolean },
	ReachedLocalDate: { today: Schema.String },
});
export type AppMessage = typeof AppMessage.Type;

export const AppModel = Schema.Struct({
	shown: Schema.NullOr(Confirmed),
	external: Schema.Number,
	observed: Schema.NullOr(Schema.Struct({ scope: Schema.String, revision: Schema.Number })),
	listening: Schema.Boolean,
	reading: Schema.Boolean,
	readFailure: Schema.NullOr(Schema.String),
	pending: Schema.NullOr(OperationSchema),
	issued: Schema.Number,
	recovering: Schema.Boolean,
	notice: Schema.NullOr(Schema.String),
	location: Schema.NullOr(opaque<StartLocation>()),
	views: opaque<SavedViews>(),
	workspace: WorkspaceState,
	reader: ReaderState,
	draft: Schema.NullOr(Draft),
	guard: Schema.NullOr(GuardedIntent),
	today: Schema.String,
	sidebarOpen: Schema.Boolean,
	sidebarSheetOpen: Schema.Boolean,
	wide: Schema.Boolean,
});
export type AppModel = typeof AppModel.Type;

export const itemsOf = (shown: ConfirmedSession | null) =>
	shown?.session.status === "ready" ? shown.session.todo_file.items : [];

const fileKey = (shown: ConfirmedSession | null) =>
	shown?.session.status === "ready"
		? `${shown.session.catalogue.active_workspace_id}\n${shown.session.todo_file.path}`
		: null;

// Reader UI belongs to one Workspace and Todo file; targets belong to one revision.
export function readerFor(previous: AppModel, next: AppModel): ReaderState {
	if (fileKey(previous.shown) !== fileKey(next.shown)) return initialReader;
	return previous.shown?.revision === next.shown?.revision
		? next.reader
		: reconcileReader(clearTargets(next.reader), itemsOf(next.shown), next.today);
}

export const settledUi = (previous: AppModel, next: AppModel): AppModel => ({
	...next,
	reader: readerFor(previous, next),
	draft: reconcileDraft(rebaseDraft(next.draft, previous.shown, next.shown), next.shown),
});

export const leftLifecycleUi = (model: AppModel): AppModel => ({
	...model,
	workspace: initialWorkspace,
	sidebarSheetOpen: false,
});

// The Workspace and saved-view forms show their own failures and stay open.
export function inlineNotice(model: AppModel, operation: Operation): AppModel {
	if (model.notice === null) return model;
	const message = model.notice;
	switch (operation.kind) {
		case "editWorkspace":
		case "deleteWorkspace": {
			const workspace = updateWorkspace(model.workspace, WorkspaceAction.Failed({ message }));
			return workspace === model.workspace ? model : { ...model, workspace, notice: null };
		}
		case "saveView":
			return model.reader.viewForm === null
				? model
				: {
						...model,
						reader: updateReader(model.reader, ReaderAction.RejectedViewName({ message })),
						notice: null,
					};
		default:
			return model;
	}
}

export function answeredUi(next: AppModel, answer: Answer): AppModel {
	switch (answer.kind) {
		case "switchWorkspace":
		case "createWorkspace":
		case "deleteWorkspace":
		case "editWorkspace":
		case "locateTodoFile":
			return answer.reply.status === "applied" && next.shown === answer.reply.confirmed
				? leftLifecycleUi(next)
				: inlineNotice(next, answer);
		case "saveView":
			return answer.reply.status === "applied" && next.views.views === answer.reply.views
				? { ...next, reader: updateReader(next.reader, ReaderAction.ClosedViewForm()) }
				: inlineNotice(next, answer);
		default:
			return next;
	}
}

export const showsStart = (model: AppModel) =>
	isStarting(model.shown) && !workspaceModal(model.workspace) && model.guard === null;

export const showsList = (model: AppModel) =>
	model.shown?.session.status === "ready" &&
	!workspaceModal(model.workspace) &&
	model.reader.viewForm === null &&
	model.guard === null;
