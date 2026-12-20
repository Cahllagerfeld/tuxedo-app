import { Clock, Effect, Schema, Stream } from "effect";
import type { ConfirmedSession } from "@tuxedo/contracts";
import type { TodoItem } from "@tuxedo/contracts/todo";
import { Command, Component, Subscription, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { localToday } from "#lib/modules/todo/domain/todo-due.ts";
import { Desktop, type DesktopError } from "./Desktop";
import {
	canWrite,
	dismissedNotice,
	identityOf,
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

// The displayed snapshot a write is bound to when it is rendered.
const Identity = Schema.Struct({
	scope: Schema.String,
	revision: Schema.Number,
	workspaceId: Schema.String,
});
const CompletionRequest = Schema.Struct({
	...Identity.fields,
	lineNumber: Schema.Number,
	expectedRaw: Schema.String,
	completed: Schema.Boolean,
});
const Write = Schema.Union([
	Schema.Struct({ kind: Schema.Literal("completion"), request: CompletionRequest }),
	Schema.Struct({ kind: Schema.Literal("undo"), request: Identity }),
]);

export const AppMessage = UiSchema.TaggedEnum({
	StartedListening: {},
	ObservedTodoFileChange: { scope: Schema.String, revision: Schema.Number },
	SucceededReadSession: { confirmed: Confirmed },
	FailedReadSession: { reason: Schema.String },
	ClickedRetry: {},
	RequestedCompletion: {
		identity: Schema.NullOr(Identity),
		lineNumber: Schema.Number,
		expectedRaw: Schema.String,
		completed: Schema.Boolean,
	},
	RequestedUndo: { identity: Schema.NullOr(Identity) },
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
	recovering: Schema.Boolean,
	notice: Schema.NullOr(Schema.String),
	today: Schema.String,
	sidebarOpen: Schema.Boolean,
	sidebarSheetOpen: Schema.Boolean,
});

/**
 * Reads the confirmed session from main. Owned by the root so no row can
 * cancel it. `refresh` reads with `refreshSession` while the session is
 * recovering from a rejected or unconfirmed write, and never repeats the write.
 */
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
		const { state, command } = transition($.model);
		const next = $.evolve(state);
		switch (command?._tag) {
			case "Read":
				return next.run(ReadSession.make({ refresh: command.refresh }));
			case "Write":
				return next.run(SubmitWrite.make({ write: command.write }));
			default:
				return next;
		}
	});

// Write messages carry the identity of the snapshot they were rendered from,
// so a message from an outdated render is refused rather than retargeted.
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
		RequestedCompletion: ($, { identity, ...target }) =>
			$.combine(session((state) => requestedCompletion(state, identity, target))),
		RequestedUndo: ($, { identity }) =>
			$.combine(session((state) => requestedUndo(state, identity))),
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
			pending: model.pending?.kind ?? null,
			notice: model.notice,
			today: model.today,
			sidebarOpen: model.sidebarOpen,
			sidebarSheetOpen: model.sidebarSheetOpen,
			messages: {
				retry: AppMessage.ClickedRetry(),
				undo: AppMessage.RequestedUndo({ identity: identityOf(model.shown) }),
				dismissNotice: AppMessage.DismissedNotice(),
				toggleCompletion: completionMessage(model.shown),
				toggleSidebar: AppMessage.ToggledSidebar(),
				toggleSidebarSheet: AppMessage.ToggledSidebarSheet(),
				dismissSidebarSheet: AppMessage.DismissedSidebarSheet(),
			},
		}),
	subscriptions: ({ model }) => {
		const identity = identityOf(model.shown);
		return [
			Subscription.make("todo-file-changes", todoFileChanges),
			Subscription.make("local-date", localDates),
			// The sheet exists only below `md`; close it once the window is wide.
			model.sidebarSheetOpen &&
				HtmlSubscription.onMediaQuery("(min-width: 48rem)", (wide) =>
					wide ? AppMessage.DismissedSidebarSheet() : undefined
				),
			// Mod+Z is the Undo button's operation. The rows skip text fields, IME
			// composition, auto-repeat, Shift+Mod+Z and open modals; the narrow
			// sidebar sheet holds focus like one. "Z" covers Caps Lock, as keys match
			// case-sensitively. Busy or stale presses reach `requestedUndo` and are
			// refused there, still swallowing the browser's own Undo outside text fields.
			identity !== null &&
				!model.sidebarSheetOpen &&
				HtmlSubscription.shortcuts(
					["z", "Z"].map((key) => ({
						key,
						mod: true,
						shift: false,
						message: AppMessage.RequestedUndo({ identity }),
					}))
				),
		];
	},
});

export const App = AppNoDeps.pipe(
	Component.provide(ReadSession.layer),
	Component.provide(SubmitWrite.layer)
);
