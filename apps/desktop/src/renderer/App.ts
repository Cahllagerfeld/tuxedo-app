import { Effect, Schema, Stream } from "effect";
import type { ConfirmedSession } from "@tuxedo/contracts";
import type { TodoItem } from "@tuxedo/contracts/todo";
import { Component, Subscription } from "effect/ui";
import { Html, HtmlCommand, HtmlSubscription } from "effect/ui/html";
import { issue, ReadSavedViews, ReadSession, RunOperation } from "./commands";
import { Desktop } from "./Desktop";
import { localDates } from "./localDates";
import {
	answeredUi,
	AppMessage,
	AppModel,
	inlineNotice,
	itemsOf,
	leftLifecycleUi,
	readerFor,
	showsList,
} from "./model";
import { changeReader } from "./reader/projection";
import { searchRef } from "./reader/Reader";
import { initialReader, ReaderAction } from "./reader/state";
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
	type SessionState,
	type SessionStep,
} from "./session";
import { Shell } from "./shell/Shell";
import {
	initialWorkspace,
	updateWorkspace,
	WorkspaceAction,
	workspaceModal,
} from "./shell/workspace";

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

const session = (
	transition: (state: SessionState) => SessionStep,
	ui: (previous: AppModel, next: AppModel) => AppModel = (_, next) => next
) =>
	AppDef.update(($) => {
		const { state, commands } = transition($.model);
		const next = { ...$.model, ...state };
		return $.set(ui($.model, { ...next, reader: readerFor($.model, next) })).run(
			...commands.map(issue)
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
