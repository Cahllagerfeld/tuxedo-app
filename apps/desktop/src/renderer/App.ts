import { Effect, Schema, Stream } from "effect";
import {
	SavedViewFilters,
	WorkspaceCreationRequest,
	type ConfirmedSession,
	type DesktopResponse,
} from "@tuxedo/contracts";
import type { TodoItem } from "@tuxedo/contracts/todo";
import { Command, Component, Subscription, UiSchema } from "effect/ui";
import { Html, HtmlCommand, HtmlSubscription } from "effect/ui/html";
import { Desktop, type DesktopError } from "./Desktop";
import { localDates } from "./localDates";
import { changeReader, reconcileReader } from "./reader/projection";
import { searchRef } from "./reader/Reader";
import {
	clearTargets,
	initialReader,
	ReaderAction,
	ReaderState,
	updateReader,
} from "./reader/state";
import {
	activeWorkspaceId,
	activity,
	answered,
	canManage,
	canWrite,
	dismissedNotice,
	failed,
	identityOf,
	initialSession,
	isPending,
	observedChange,
	readFailed,
	readSucceeded,
	refreshed,
	requestedCompletion,
	requestedCreate,
	requestedDelete,
	requestedDeleteView,
	requestedFile,
	requestedSaveView,
	requestedShowDeferred,
	requestedSortOrder,
	requestedSwitch,
	requestedUndo,
	retried,
	retriedViews,
	startedListening,
	viewsRead,
	viewsReadFailed,
	viewsWritable,
	wentHome,
	type Answer,
	type Operation,
	type SavedViews,
	type SessionCommand,
	type SessionState,
	type SessionStep,
} from "./session";
import { Shell } from "./shell/Shell";
import {
	initialWorkspace,
	pickedFile,
	updateWorkspace,
	WorkspaceAction,
	WorkspaceState,
	workspaceModal,
} from "./shell/workspace";

// Validated at the Desktop bridge.
const opaque = <A>() =>
	Schema.declare((value: unknown): value is A => typeof value === "object" && value !== null);
const Confirmed = opaque<ConfirmedSession>();
const OperationSchema = opaque<Operation>();
const AnswerSchema = opaque<Answer>();
const ViewsReply = opaque<DesktopResponse<"readSavedViews">>();

const Identity = Schema.Struct({
	scope: Schema.String,
	revision: Schema.Number,
	workspaceId: Schema.String,
});
const ViewsKey = Schema.Struct({ workspaceId: Schema.String, request: Schema.Number });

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
	ClickedHome: {},
	RequestedSwitch: { workspaceId: Schema.String },
	RequestedCreate: { request: WorkspaceCreationRequest },
	RequestedDelete: { workspaceId: Schema.String },
	RequestedFile: { kind: Schema.Literals(["open", "save"]) },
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
	PressedSearchShortcut: {},
	DismissedNotice: {},
	ToggledSidebar: {},
	ToggledSidebarSheet: {},
	DismissedSidebarSheet: {},
	ChangedWindowWidth: { wide: Schema.Boolean },
	ReachedLocalDate: { today: Schema.String },
});
type AppMessage = typeof AppMessage.Type;

const AppModel = Schema.Struct({
	shown: Schema.NullOr(Confirmed),
	observed: Schema.NullOr(Schema.Struct({ scope: Schema.String, revision: Schema.Number })),
	listening: Schema.Boolean,
	reading: Schema.Boolean,
	readFailure: Schema.NullOr(Schema.String),
	pending: Schema.NullOr(OperationSchema),
	issued: Schema.Number,
	recovering: Schema.Boolean,
	notice: Schema.NullOr(Schema.String),
	home: Schema.Boolean,
	views: opaque<SavedViews>(),
	workspace: WorkspaceState,
	reader: ReaderState,
	today: Schema.String,
	sidebarOpen: Schema.Boolean,
	sidebarSheetOpen: Schema.Boolean,
	wide: Schema.Boolean,
});
type AppModel = typeof AppModel.Type;

export class ReadSession extends Command.Service<ReadSession>()("tuxedo/renderer/ReadSession", {
	args: { refresh: Schema.Boolean },
	success: AppMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const desktop = yield* Desktop;
			return ({ refresh }) =>
				(refresh ? desktop.refreshSession : desktop.readSession).pipe(
					Effect.match({
						onSuccess: (confirmed) => AppMessage.SucceededReadSession({ confirmed }),
						onFailure: (error: DesktopError) =>
							AppMessage.FailedReadSession({ reason: error.message }),
					})
				);
		})
	);
}

export class RunOperation extends Command.Service<RunOperation>()("tuxedo/renderer/RunOperation", {
	args: { operation: OperationSchema },
	success: AppMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const desktop = yield* Desktop;
			return ({ operation }) => {
				const send = desktop[operation.kind] as (
					request: Operation["request"]
				) => Effect.Effect<Answer["reply"], DesktopError>;
				return send(operation.request).pipe(
					Effect.match({
						onSuccess: (reply) =>
							AppMessage.AnsweredOperation({ answer: { ...operation, reply } as Answer }),
						onFailure: (error) => AppMessage.FailedOperation({ operation, reason: error.message }),
					})
				);
			};
		})
	);
}

export class ReadSavedViews extends Command.Service<ReadSavedViews>()(
	"tuxedo/renderer/ReadSavedViews",
	{ args: { key: ViewsKey }, success: AppMessage }
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const desktop = yield* Desktop;
			return ({ key }) =>
				desktop.readSavedViews({ workspaceId: key.workspaceId }).pipe(
					Effect.match({
						onSuccess: (reply) => AppMessage.SucceededReadSavedViews({ key, reply }),
						onFailure: (error) => AppMessage.FailedReadSavedViews({ key, reason: error.message }),
					})
				);
		})
	);
}

const todoFileChanges = Stream.unwrap(
	Effect.gen(function* () {
		return (yield* Desktop).observeTodoFiles;
	})
).pipe(
	Stream.map((signal) =>
		signal._tag === "Listening"
			? AppMessage.StartedListening()
			: AppMessage.ObservedTodoFileChange({
					scope: signal.change.scope,
					revision: signal.change.revision,
				})
	)
);

const AppDef = Html.component({
	name: "App",
	props: Schema.Struct({ today: Schema.String }),
	model: AppModel,
	message: AppMessage,
});

const command = (command: SessionCommand) => {
	switch (command._tag) {
		case "Read":
			return ReadSession.make({ refresh: command.refresh });
		case "Run":
			return RunOperation.make({ operation: command.operation });
		case "ReadViews":
			return ReadSavedViews.make({
				key: { workspaceId: command.workspaceId, request: command.request },
			});
	}
};

const itemsOf = (shown: ConfirmedSession | null) =>
	shown?.session.status === "ready" ? shown.session.todo_file.items : [];

const fileKey = (shown: ConfirmedSession | null) =>
	shown?.session.status === "ready"
		? `${shown.session.catalogue.active_workspace_id}\n${shown.session.todo_file.path}`
		: null;

// Reader UI belongs to one Workspace and Todo file; targets belong to one revision.
function readerFor(previous: AppModel, next: AppModel): ReaderState {
	if (fileKey(previous.shown) !== fileKey(next.shown)) return initialReader;
	return previous.shown?.revision === next.shown?.revision
		? next.reader
		: reconcileReader(clearTargets(next.reader), itemsOf(next.shown), next.today);
}

const leftLifecycleUi = (model: AppModel): AppModel => ({
	...model,
	workspace: initialWorkspace,
	sidebarSheetOpen: false,
});

// Workspace and saved-view forms show their own failures and stay open.
function inlineNotice(model: AppModel, operation: Operation): AppModel {
	if (model.notice === null) return model;
	const message = model.notice;
	switch (operation.kind) {
		case "createWorkspace":
		case "deleteWorkspace":
		case "selectTodoFile":
		case "selectNewTodoFile": {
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

function answeredUi(next: AppModel, answer: Answer): AppModel {
	switch (answer.kind) {
		case "switchWorkspace":
		case "createWorkspace":
		case "deleteWorkspace":
			return answer.reply.status === "applied" && next.shown === answer.reply.confirmed
				? leftLifecycleUi(next)
				: inlineNotice(next, answer);
		case "saveView":
			return answer.reply.status === "applied" && next.views.views === answer.reply.views
				? { ...next, reader: updateReader(next.reader, ReaderAction.ClosedViewForm()) }
				: inlineNotice(next, answer);
		case "selectTodoFile":
		case "selectNewTodoFile": {
			const { reply } = answer;
			if (reply === null) return next;
			const choice = typeof reply === "string" ? { todoPath: reply } : reply;
			return { ...next, workspace: pickedFile(next.workspace, choice) };
		}
		default:
			return next;
	}
}

const session = (
	transition: (state: SessionState) => SessionStep,
	ui: (previous: AppModel, next: AppModel) => AppModel = (_, next) => next
) =>
	AppDef.update(($) => {
		const { state, commands } = transition($.model);
		const next = { ...$.model, ...state };
		return $.set(ui($.model, { ...next, reader: readerFor($.model, next) })).run(
			...commands.map(command)
		);
	});

const completionMessage = (shown: ConfirmedSession | null) => {
	const identity = identityOf(shown);
	return (item: TodoItem) =>
		AppMessage.RequestedCompletion({
			identity,
			lineNumber: item.line_number,
			expectedRaw: item.raw,
			completed: !item.completed,
		});
};

const workspaceAction = (action: WorkspaceAction) => AppMessage.ChangedWorkspace({ action });
const readerAction = (action: ReaderAction) => AppMessage.ChangedReader({ action });

const showsList = (model: AppModel) =>
	model.shown?.session.status === "ready" &&
	!model.home &&
	!workspaceModal(model.workspace) &&
	model.reader.viewForm === null;

export const AppNoDeps = AppDef.make({
	init: ($) => ({
		...initialSession,
		workspace: initialWorkspace,
		reader: initialReader,
		today: $.props.today,
		sidebarOpen: true,
		sidebarSheetOpen: false,
		wide: true,
	}),
	update: {
		StartedListening: session(startedListening),
		ObservedTodoFileChange: ($, change) =>
			$.combine(session((state) => observedChange(state, change))),
		SucceededReadSession: ($, { confirmed }) =>
			$.combine(session((state) => readSucceeded(state, confirmed))),
		FailedReadSession: ($, { reason }) => $.combine(session((state) => readFailed(state, reason))),
		ClickedRetry: session(retried),
		ClickedRefresh: session(refreshed),
		RequestedCompletion: ($, { identity, ...target }) =>
			$.combine(session((state) => requestedCompletion(state, identity, target))),
		RequestedUndo: ($, { identity }) =>
			$.combine(session((state) => requestedUndo(state, identity))),
		RequestedSortOrder: ($, { identity, sortOrder }) =>
			$.combine(session((state) => requestedSortOrder(state, identity, sortOrder))),
		RequestedShowDeferred: ($, { identity, showDeferred }) =>
			$.combine(session((state) => requestedShowDeferred(state, identity, showDeferred))),
		ClickedHome: session(wentHome, (_, next) => leftLifecycleUi(next)),
		RequestedSwitch: ($, { workspaceId }) =>
			$.combine(
				session(
					(state) => requestedSwitch(state, workspaceId),
					(_, next) =>
						activeWorkspaceId(next.shown) === workspaceId ? leftLifecycleUi(next) : next
				)
			),
		RequestedCreate: ($, { request }) =>
			$.combine(session((state) => requestedCreate(state, request))),
		RequestedDelete: ($, { workspaceId }) =>
			$.combine(session((state) => requestedDelete(state, workspaceId))),
		RequestedFile: ($, { kind }) => $.combine(session((state) => requestedFile(state, kind))),
		RequestedSaveView: ($, { workspaceId, name, filters }) =>
			$.combine(session((state) => requestedSaveView(state, workspaceId, name, filters))),
		RequestedDeleteView: ($, { workspaceId, viewId }) =>
			$.combine(session((state) => requestedDeleteView(state, workspaceId, viewId))),
		ClickedRetryViews: session(retriedViews),
		AnsweredOperation: ($, { answer }) =>
			$.combine(
				session(
					(state) => answered(state, answer),
					(previous, next) => (isPending(previous, answer) ? answeredUi(next, answer) : next)
				)
			),
		FailedOperation: ($, { operation, reason }) =>
			$.combine(
				session(
					(state) => failed(state, operation, reason),
					(previous, next) =>
						isPending(previous, operation) ? inlineNotice(next, operation) : next
				)
			),
		SucceededReadSavedViews: ($, { key, reply }) =>
			$.combine(session((state) => viewsRead(state, key, reply))),
		FailedReadSavedViews: ($, { key, reason }) =>
			$.combine(session((state) => viewsReadFailed(state, key, reason))),
		ChangedWorkspace: ($, { action }) =>
			$.evolve({ workspace: (workspace) => updateWorkspace(workspace, action) }),
		ChangedReader: ($, { action }) =>
			$.evolve({
				reader: (reader) => changeReader(reader, action, itemsOf($.model.shown), $.model.today),
				sidebarSheetOpen: (open) => open && action._tag !== "OpenedViewForm",
			}),
		PressedSearchShortcut: ($) => $.run(HtmlCommand.focus(searchRef, () => Component.noop)),
		DismissedNotice: session(dismissedNotice),
		ToggledSidebar: ($) => $.evolve({ sidebarOpen: (open) => !open }),
		ToggledSidebarSheet: ($) => $.evolve({ sidebarSheetOpen: (open) => !open }),
		DismissedSidebarSheet: ($) => $.evolve({ sidebarSheetOpen: false }),
		ChangedWindowWidth: ($, { wide }) =>
			$.evolve({ wide, sidebarSheetOpen: (open) => open && !wide }),
		ReachedLocalDate: ($, { today }) => $.evolve({ today }),
	},
	view: (h, model) => {
		const identity = identityOf(model.shown);
		const workspaceId = activeWorkspaceId(model.shown);
		const writable = canWrite(model);
		const toggleCompletion = completionMessage(model.shown);
		return Shell(h, {
			shown: model.shown,
			reading: model.reading,
			readFailure: model.readFailure,
			canWrite: writable,
			canManage: canManage(model),
			activity: activity(model),
			notice: model.notice,
			today: model.today,
			home: model.home,
			sidebarOpen: model.sidebarOpen,
			sidebarSheetOpen: model.sidebarSheetOpen,
			workspace: model.workspace,
			reader: {
				state: model.reader,
				today: model.today,
				canWrite: writable,
				canWriteViews: viewsWritable(model, workspaceId),
				toggleCompletion,
				change: readerAction,
				sort: (sortOrder) => AppMessage.RequestedSortOrder({ identity, sortOrder }),
				showDeferred: (showDeferred) =>
					AppMessage.RequestedShowDeferred({ identity, showDeferred }),
				views: model.views.views,
				viewsLoading: model.views.loading,
				viewsError: model.views.error,
				retryViews: AppMessage.ClickedRetryViews(),
				saveView: (name, filters) => AppMessage.RequestedSaveView({ workspaceId, name, filters }),
				deleteView: (viewId) => AppMessage.RequestedDeleteView({ workspaceId, viewId }),
				dismissSidebarSheet: AppMessage.DismissedSidebarSheet(),
			},
			messages: {
				retry: AppMessage.ClickedRetry(),
				refresh: AppMessage.ClickedRefresh(),
				undo: AppMessage.RequestedUndo({ identity }),
				dismissNotice: AppMessage.DismissedNotice(),
				toggleCompletion,
				toggleSidebar: AppMessage.ToggledSidebar(),
				toggleSidebarSheet: AppMessage.ToggledSidebarSheet(),
				dismissSidebarSheet: AppMessage.DismissedSidebarSheet(),
				workspace: workspaceAction,
				home: AppMessage.ClickedHome(),
				switchWorkspace: (workspaceId) => AppMessage.RequestedSwitch({ workspaceId }),
				deleteWorkspace: (workspaceId) => AppMessage.RequestedDelete({ workspaceId }),
				createWorkspace: (request) => AppMessage.RequestedCreate({ request }),
				chooseFile: (kind) => AppMessage.RequestedFile({ kind }),
			},
		});
	},
	subscriptions: ({ model }) => {
		const identity = identityOf(model.shown);
		const list = showsList(model);
		// Both cases cover Caps Lock; a refused Undo still swallows the browser's Undo.
		const shortcut = (letter: string, message: AppMessage, shift = false) =>
			[letter, letter.toUpperCase()].map((key) => ({ key, mod: true, shift, message }));
		const rows = [
			...(list && !model.sidebarSheetOpen
				? [
						...(identity === null ? [] : shortcut("z", AppMessage.RequestedUndo({ identity }))),
						...shortcut("f", AppMessage.PressedSearchShortcut()),
						...shortcut("p", workspaceAction(WorkspaceAction.OpenedMenu({ place: "header" }))),
						...(viewsWritable(model, activeWorkspaceId(model.shown))
							? shortcut("s", readerAction(ReaderAction.OpenedViewForm()), true)
							: []),
					]
				: []),
			...(list
				? shortcut("b", model.wide ? AppMessage.ToggledSidebar() : AppMessage.ToggledSidebarSheet())
				: []),
			...(canManage(model) &&
			!workspaceModal(model.workspace) &&
			model.reader.viewForm === null &&
			!model.sidebarSheetOpen
				? shortcut("n", workspaceAction(WorkspaceAction.StartedCreation()), true)
				: []),
		];
		return [
			Subscription.make("todo-file-changes", todoFileChanges),
			Subscription.make(
				"local-date",
				localDates.pipe(Stream.map((today) => AppMessage.ReachedLocalDate({ today })))
			),
			HtmlSubscription.onMediaQuery("(min-width: 48rem)", (wide) =>
				AppMessage.ChangedWindowWidth({ wide })
			),
			rows.length > 0 && HtmlSubscription.shortcuts(rows),
		];
	},
});

export const App = AppNoDeps.pipe(
	Component.provide(ReadSession.layer),
	Component.provide(RunOperation.layer),
	Component.provide(ReadSavedViews.layer)
);
