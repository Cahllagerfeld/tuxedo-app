import { Clock, Effect, Schema, Stream } from "effect";
import type { ConfirmedSession } from "@tuxedo/contracts";
import type { TodoItem } from "@tuxedo/contracts/todo";
import { Command, Component, Subscription, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { localToday } from "#lib/modules/todo/domain/todo-due.ts";
import { Desktop } from "./Desktop";
import {
	canWrite,
	dismissedNotice,
	initialSession,
	observedChange,
	readFailed,
	readSucceeded,
	requestedCompletion,
	requestedUndo,
	retried,
	startedListening,
	writeAnswered,
	writeFailed,
	type SessionState,
	type SessionStep,
	type TodoOutcome,
} from "./session";
import { Shell } from "./shell/Shell";

// Validated by the Desktop Layer at the bridge; the Model only carries them.
const Confirmed = Schema.declare(
	(value: unknown): value is ConfirmedSession => typeof value === "object" && value !== null
);
const Outcome = Schema.declare(
	(value: unknown): value is TodoOutcome => typeof value === "object" && value !== null
);

// The displayed identity a write request is bound to when it is rendered.
const Identity = { scope: Schema.String, revision: Schema.Number, workspaceId: Schema.String };
const CompletionRequest = Schema.Struct({
	...Identity,
	lineNumber: Schema.Number,
	expectedRaw: Schema.String,
	completed: Schema.Boolean,
});
const UndoRequest = Schema.Struct(Identity);
const Write = Schema.Union([
	Schema.Struct({ kind: Schema.Literal("completion"), request: CompletionRequest }),
	Schema.Struct({ kind: Schema.Literal("undo"), request: UndoRequest }),
]);

export const AppMessage = UiSchema.TaggedEnum({
	StartedListening: {},
	ObservedTodoFileChange: { scope: Schema.String, revision: Schema.Number },
	SucceededReadSession: { confirmed: Confirmed },
	FailedReadSession: { reason: Schema.String },
	ClickedRetry: {},
	RequestedCompletion: { request: CompletionRequest },
	RequestedUndo: { request: UndoRequest },
	AnsweredWrite: { write: Write, outcome: Outcome },
	FailedWrite: { write: Write, reason: Schema.String },
	DismissedNotice: {},
	ToggledSidebar: {},
	ToggledSidebarSheet: {},
	DismissedSidebarSheet: {},
	ReachedLocalDate: { today: Schema.String },
});

const AppModel = Schema.Struct({
	shown: Schema.NullOr(Confirmed),
	observed: Schema.NullOr(Schema.Struct({ scope: Schema.String, revision: Schema.Number })),
	listening: Schema.Boolean,
	reading: Schema.Boolean,
	readFailure: Schema.NullOr(Schema.String),
	pending: Schema.NullOr(Write),
	recovery: Schema.NullOr(Schema.Literals(["read", "refresh"])),
	notice: Schema.NullOr(Schema.String),
	today: Schema.String,
	sidebarOpen: Schema.Boolean,
	sidebarSheetOpen: Schema.Boolean,
});

const readMessages = {
	onSuccess: (confirmed: ConfirmedSession) => AppMessage.SucceededReadSession({ confirmed }),
	onFailure: (error: { readonly message: string }) =>
		AppMessage.FailedReadSession({ reason: error.message }),
};

/** Reads the confirmed session from main. Owned by the root so no row can cancel it. */
export class ReadSession extends Command.Service<ReadSession>()("tuxedo/renderer/ReadSession", {
	success: AppMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const desktop = yield* Desktop;
			return () => desktop.readSession.pipe(Effect.match(readMessages));
		})
	);
}

/** Reconciles disk after a write whose outcome is unknown. Never repeats the write. */
export class RefreshSession extends Command.Service<RefreshSession>()(
	"tuxedo/renderer/RefreshSession",
	{ success: AppMessage }
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const desktop = yield* Desktop;
			return () => desktop.refreshSession.pipe(Effect.match(readMessages));
		})
	);
}

/**
 * Sends the one pending write. Owned by the root, so a row leaving the List
 * cannot interrupt it, and answered with the write it settles.
 */
export class SubmitWrite extends Command.Service<SubmitWrite>()("tuxedo/renderer/SubmitWrite", {
	args: { write: Write },
	success: AppMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const desktop = yield* Desktop;
			return ({ write }) =>
				(write.kind === "completion"
					? desktop.setTodoCompletion(write.request)
					: desktop.undoTodo(write.request)
				).pipe(
					Effect.match({
						onSuccess: (outcome) => AppMessage.AnsweredWrite({ write, outcome }),
						onFailure: (error) => AppMessage.FailedWrite({ write, reason: error.message }),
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

// Emits the local calendar date after each local midnight.
const localDates = Stream.fromEffectRepeat(
	Effect.gen(function* () {
		const now = new Date(yield* Clock.currentTimeMillis);
		const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
		yield* Effect.sleep(midnight.getTime() - now.getTime());
		return AppMessage.ReachedLocalDate({
			today: localToday(new Date(yield* Clock.currentTimeMillis)),
		});
	})
);

const AppDef = Html.component({
	name: "App",
	props: Schema.Struct({ today: Schema.String }),
	model: AppModel,
	message: AppMessage,
});

// Runs one pure session transition and issues the Command it asks for.
const session = (transition: (state: SessionState) => SessionStep) =>
	AppDef.update(($) => {
		const { state, command } = transition({
			shown: $.model.shown,
			observed: $.model.observed,
			listening: $.model.listening,
			reading: $.model.reading,
			readFailure: $.model.readFailure,
			pending: $.model.pending,
			recovery: $.model.recovery,
			notice: $.model.notice,
		});
		const next = $.evolve({
			shown: state.shown,
			observed: state.observed,
			listening: state.listening,
			reading: state.reading,
			readFailure: state.readFailure,
			pending: state.pending,
			recovery: state.recovery,
			notice: state.notice,
		});
		switch (command?._tag) {
			case "ReadSession":
				return next.run(ReadSession.make());
			case "RefreshSession":
				return next.run(RefreshSession.make());
			case "Write":
				return next.run(SubmitWrite.make({ write: command.write }));
			default:
				return next;
		}
	});

// Write messages carry the identity of the snapshot they were rendered from,
// so a message from an outdated render is refused rather than retargeted.
const identityOf = (shown: ConfirmedSession | null) =>
	shown?.session.status === "ready" && shown.session.catalogue.active_workspace_id !== null
		? {
				scope: shown.scope,
				revision: shown.revision,
				workspaceId: shown.session.catalogue.active_workspace_id,
			}
		: null;

// Never matches a confirmed snapshot; only built when nothing is displayed.
const noIdentity = { scope: "", revision: -1, workspaceId: "" };

const undoMessage = (shown: ConfirmedSession | null) =>
	AppMessage.RequestedUndo({ request: identityOf(shown) ?? noIdentity });

const completionMessage = (shown: ConfirmedSession | null) => (item: TodoItem) =>
	AppMessage.RequestedCompletion({
		request: {
			...(identityOf(shown) ?? noIdentity),
			lineNumber: item.line_number,
			expectedRaw: item.raw,
			completed: !item.completed,
		},
	});

const pendingKind = (model: { readonly pending: SessionState["pending"] }) =>
	model.pending?.kind ?? null;

export const AppNoDeps = AppDef.make({
	init: ($) => ({
		...initialSession,
		today: $.props.today,
		sidebarOpen: true,
		sidebarSheetOpen: false,
	}),
	update: {
		StartedListening: session(startedListening),
		ObservedTodoFileChange: ($, change) =>
			$.combine(session((state) => observedChange(state, change))),
		SucceededReadSession: ($, { confirmed }) =>
			$.combine(session((state) => readSucceeded(state, confirmed))),
		FailedReadSession: ($, { reason }) => $.combine(session((state) => readFailed(state, reason))),
		ClickedRetry: session(retried),
		RequestedCompletion: ($, { request }) =>
			$.combine(session((state) => requestedCompletion(state, request))),
		RequestedUndo: ($, { request }) => $.combine(session((state) => requestedUndo(state, request))),
		AnsweredWrite: ($, { write, outcome }) =>
			$.combine(session((state) => writeAnswered(state, write, outcome))),
		FailedWrite: ($, { write, reason }) =>
			$.combine(session((state) => writeFailed(state, write, reason))),
		DismissedNotice: session(dismissedNotice),
		ToggledSidebar: ($) => $.evolve({ sidebarOpen: (open) => !open }),
		ToggledSidebarSheet: ($) => $.evolve({ sidebarSheetOpen: (open) => !open }),
		DismissedSidebarSheet: ($) => $.evolve({ sidebarSheetOpen: false }),
		ReachedLocalDate: ($, { today }) => $.evolve({ today }),
	},
	view: (h, model) =>
		Shell(h, {
			shown: model.shown,
			reading: model.reading,
			readFailure: model.readFailure,
			canWrite: canWrite(model),
			pending: pendingKind(model),
			notice: model.notice,
			today: model.today,
			sidebarOpen: model.sidebarOpen,
			sidebarSheetOpen: model.sidebarSheetOpen,
			messages: {
				retry: AppMessage.ClickedRetry(),
				undo: undoMessage(model.shown),
				dismissNotice: AppMessage.DismissedNotice(),
				toggleCompletion: completionMessage(model.shown),
				toggleSidebar: AppMessage.ToggledSidebar(),
				toggleSidebarSheet: AppMessage.ToggledSidebarSheet(),
				dismissSidebarSheet: AppMessage.DismissedSidebarSheet(),
			},
		}),
	subscriptions: ({ model }) => [
		Subscription.make("todo-file-changes", todoFileChanges),
		Subscription.make("local-date", localDates),
		// Mod+Z is the Undo button's operation. The rows skip text fields, IME
		// composition, auto-repeat, Shift+Mod+Z and open modals; the narrow
		// sidebar sheet holds focus like one. Busy or stale presses reach
		// `requestedUndo` and are refused there, still swallowing the browser's
		// own Undo outside text fields.
		identityOf(model.shown) !== null &&
			!model.sidebarSheetOpen &&
			HtmlSubscription.shortcuts(
				["z", "Z"].map((key) => ({
					key,
					mod: true,
					shift: false,
					message: undoMessage(model.shown),
				}))
			),
	],
});

export const App = AppNoDeps.pipe(
	Component.provide(ReadSession.layer),
	Component.provide(RefreshSession.layer),
	Component.provide(SubmitWrite.layer)
);
