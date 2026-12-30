import { Effect, Stream } from "effect";
import { Component, Subscription } from "effect/ui";
import { HtmlCommand, type HtmlKeyboard, HtmlSubscription } from "effect/ui/html";

import type { ConfirmedSession } from "@tuxedo/contracts";
import type { TodoItem } from "@tuxedo/contracts/todo";

import { ReadSavedViews, ReadSession, RunOperation, SuggestFile } from "./commands";
import { Desktop } from "./Desktop";
import { draftGuard } from "./draftGuard";
import { focusOn } from "./editor/Editor";
import type { EditorAction } from "./editor/state";
import {
	canSubmit,
	changedEditor,
	draftStatus,
	editing,
	focusOf,
	noticeAfter,
	pressedQuickAdd,
	settleDraft,
	completionOf,
} from "./editor/transitions";
import { localDates } from "./localDates";
import {
	answeredUi,
	AppMessage,
	GuardedIntent,
	inlineNotice,
	itemsOf,
	showsList,
	showsStart,
} from "./model";
import { changeReader } from "./reader/projection";
import { searchRef } from "./reader/Reader";
import { BuiltInPlace, initialReader, Place, ReaderAction } from "./reader/state";
import {
	activeWorkspaceId,
	activity,
	answered,
	canManage,
	canWrite,
	dismissedNotice,
	failed,
	FileChoice,
	fileSuggested,
	identityOf,
	initialSession,
	isPending,
	observedChange,
	readFailed,
	readSucceeded,
	refreshed,
	requestedCompletion,
	requestedDelete,
	requestedDeleteView,
	requestedEdit,
	requestedFile,
	requestedSaveView,
	requestedShowDeferred,
	requestedSortOrder,
	requestedUndo,
	retried,
	retriedViews,
	startedListening,
	viewsRead,
	viewsReadFailed,
	viewsWritable,
} from "./session";
import { Shell } from "./shell/Shell";
import { initialWorkspace, WorkspaceAction, workspaceModal } from "./shell/workspace";
import {
	AppDef,
	guarded,
	guardedWorkspaceAction,
	proceed,
	session,
	switchTo,
	write,
} from "./updates";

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
const editorAction = (action: EditorAction) => AppMessage.ChangedEditor({ action });

export const AppNoDeps = AppDef.make({
	init: ($) => ({
		...initialSession,
		workspace: initialWorkspace,
		reader: initialReader,
		draft: null,
		guard: null,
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
			$.combine(write((state) => requestedCompletion(state, identity, target))),
		RequestedUndo: ($, { identity }) => $.combine(write((state) => requestedUndo(state, identity))),
		RequestedSortOrder: ($, { identity, sortOrder }) =>
			$.combine(write((state) => requestedSortOrder(state, identity, sortOrder))),
		RequestedShowDeferred: ($, { identity, showDeferred }) =>
			$.combine(write((state) => requestedShowDeferred(state, identity, showDeferred))),
		RequestedSwitch: ($, { workspaceId }) =>
			$.combine(
				activeWorkspaceId($.model.shown) === workspaceId
					? switchTo(workspaceId)
					: guarded(GuardedIntent.Switch({ workspaceId }))
			),
		RequestedOpen: ($, { path }) => $.combine(guarded(GuardedIntent.Open({ path }))),
		RequestedCreate: guarded(GuardedIntent.Create()),
		RequestedEdit: ($, { request }) => $.combine(session((state) => requestedEdit(state, request))),
		RequestedDelete: ($, { workspaceId }) =>
			$.combine(session((state) => requestedDelete(state, workspaceId))),
		RequestedFile: ($, { choice }) => $.combine(session((state) => requestedFile(state, choice))),
		SucceededSuggestFile: ($, { reply }) =>
			$.combine(session((state) => fileSuggested(state, reply))),
		RequestedSaveView: ($, { workspaceId, name, filters }) =>
			$.combine(session((state) => requestedSaveView(state, workspaceId, name, filters))),
		RequestedDeleteView: ($, { workspaceId, viewId }) =>
			$.combine(session((state) => requestedDeleteView(state, workspaceId, viewId))),
		ClickedRetryViews: session(retriedViews),
		AnsweredOperation: ($, { answer }) =>
			$.combine(
				session(
					(state) => answered(state, answer),
					(previous, next) => {
						if (!isPending(previous, answer)) return next;
						const ui = answeredUi(next, answer);
						return answer.kind === "appendTodoLine" ||
							answer.kind === "editTodoLine" ||
							answer.kind === "createWorkspace"
							? settleDraft(ui, answer.id, answer.reply)
							: ui;
					}
				)
			),
		FailedOperation: ($, { operation, reason }) =>
			$.combine(
				session(
					(state) => failed(state, operation, reason),
					(previous, next) =>
						isPending(previous, operation)
							? settleDraft(inlineNotice(next, operation), operation.id, undefined)
							: next
				)
			),
		SucceededReadSavedViews: ($, { key, reply }) =>
			$.combine(session((state) => viewsRead(state, key, reply))),
		FailedReadSavedViews: ($, { key, reason }) =>
			$.combine(session((state) => viewsReadFailed(state, key, reason))),
		ChangedWorkspace: ($, { action }) => $.combine(guardedWorkspaceAction($.model, action)),
		ChangedReader: ($, { action }) => {
			const { model } = $;
			const reader = changeReader(model.reader, action, itemsOf(model.shown), model.today);
			return $.evolve({
				reader,
				notice: noticeAfter(model, reader),
				sidebarSheetOpen: (open) => open && action._tag !== "OpenedViewForm",
			});
		},
		ChangedEditor: ($, { action }) => $.combine(session((model) => changedEditor(model, action))),
		PressedQuickAdd: session(pressedQuickAdd),
		ReturnedToDraft: ($) => {
			const focus = focusOf($.model.draft);
			const next = $.set({ ...$.model, guard: null });
			return focus === undefined ? next : next.run(focusOn(focus));
		},
		DiscardedDraft: ($) =>
			$.model.guard === null || draftStatus($.model.draft) === "saving"
				? $.model
				: $.combine(($) => ({ ...$.model, draft: null, guard: null }), proceed($.model.guard)),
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
		const writable = canWrite(model) && !editing(model.draft);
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
			location: model.location,
			sidebarOpen: model.sidebarOpen,
			sidebarSheetOpen: model.sidebarSheetOpen,
			workspace: model.workspace,
			guard:
				model.guard === null || model.draft === null
					? null
					: {
							text: model.draft.text,
							returnToDraft: AppMessage.ReturnedToDraft(),
							discard: AppMessage.DiscardedDraft(),
						},
			reader: {
				state: model.reader,
				external: model.external,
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
				editor: {
					draft: model.draft,
					...completionOf(model),
					saving: draftStatus(model.draft) === "saving",
					canSubmit: canSubmit(model),
					send: editorAction,
				},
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
				switchWorkspace: (workspaceId) => AppMessage.RequestedSwitch({ workspaceId }),
				deleteWorkspace: (workspaceId) => AppMessage.RequestedDelete({ workspaceId }),
				editWorkspace: (request) => AppMessage.RequestedEdit({ request }),
				openFile: (path) => AppMessage.RequestedOpen({ path }),
				createFile: AppMessage.RequestedCreate(),
				chooseLocation: AppMessage.RequestedFile({ choice: FileChoice.SaveTo() }),
				locateFile: (workspaceId) =>
					AppMessage.RequestedFile({ choice: FileChoice.Locate({ workspaceId }) }),
			},
		});
	},
	subscriptions: ({ model }) => {
		const identity = identityOf(model.shown);
		const list = showsList(model);
		// Both cases cover Caps Lock; a refused Undo still swallows the browser's Undo.
		const shortcut = (
			letter: string,
			message: AppMessage,
			options: Pick<HtmlKeyboard.Shortcut<AppMessage>, "shift" | "whileTyping"> = {}
		) =>
			[letter, letter.toUpperCase()].map((key) => ({
				key,
				mod: true,
				shift: false,
				...options,
				message,
			}));
		const rows = [
			...(list && !model.sidebarSheetOpen
				? [
						...(identity === null ? [] : shortcut("z", AppMessage.RequestedUndo({ identity }))),
						...shortcut("f", AppMessage.PressedSearchShortcut(), { whileTyping: true }),
						...shortcut("n", AppMessage.PressedQuickAdd(), { whileTyping: true }),
						...BuiltInPlace.literals.flatMap((name, index) =>
							shortcut(
								`${index + 1}`,
								readerAction(ReaderAction.WentTo({ place: Place.BuiltIn({ name }) })),
								{
									whileTyping: true,
								}
							)
						),
						...shortcut("p", workspaceAction(WorkspaceAction.OpenedMenu({ place: "header" }))),
						...(viewsWritable(model, activeWorkspaceId(model.shown))
							? shortcut("s", readerAction(ReaderAction.OpenedViewForm()), { shift: true })
							: []),
					]
				: []),
			...(list
				? shortcut("b", model.wide ? AppMessage.ToggledSidebar() : AppMessage.ToggledSidebarSheet())
				: []),
			...(canManage(model) &&
			!workspaceModal(model.workspace) &&
			model.reader.viewForm === null &&
			model.guard === null &&
			!model.sidebarSheetOpen
				? [
						...shortcut("n", AppMessage.RequestedCreate(), { shift: true, whileTyping: true }),
						...shortcut("o", AppMessage.RequestedOpen({ path: null }), { whileTyping: true }),
					]
				: []),
			...(showsStart(model)
				? shortcut("n", AppMessage.PressedQuickAdd(), { whileTyping: true })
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
			draftGuard(draftStatus(model.draft)),
		];
	},
});

export const App = AppNoDeps.pipe(
	Component.provide(ReadSession.layer),
	Component.provide(RunOperation.layer),
	Component.provide(ReadSavedViews.layer),
	Component.provide(SuggestFile.layer)
);
