import { Clock, Effect, Schema, Stream } from "effect";
import type { ConfirmedSession } from "@tuxedo/contracts";
import { Command, Component, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { localToday } from "#lib/modules/todo/domain/todo-due.ts";
import { Desktop } from "./Desktop";
import {
	initialSession,
	observedChange,
	readFailed,
	readSucceeded,
	retried,
	startedListening,
	type SessionState,
	type SessionStep,
} from "./session";
import { Shell } from "./shell/Shell";

// Validated by the Desktop Layer at the bridge; the Model only carries it.
const Confirmed = Schema.declare(
	(value: unknown): value is ConfirmedSession => typeof value === "object" && value !== null
);

export const AppMessage = UiSchema.TaggedEnum({
	StartedListening: {},
	ObservedTodoFileChange: { scope: Schema.String, revision: Schema.Number },
	SucceededReadSession: { confirmed: Confirmed },
	FailedReadSession: { reason: Schema.String },
	ClickedRetry: {},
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
	today: Schema.String,
	sidebarOpen: Schema.Boolean,
	sidebarSheetOpen: Schema.Boolean,
});

/** Reads the confirmed session from main. Owned by the root so no row can cancel it. */
export class ReadSession extends Command.Service<ReadSession>()("tuxedo/renderer/ReadSession", {
	success: AppMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const desktop = yield* Desktop;
			return () =>
				desktop.readSession.pipe(
					Effect.match({
						onSuccess: (confirmed) => AppMessage.SucceededReadSession({ confirmed }),
						onFailure: (error) => AppMessage.FailedReadSession({ reason: error.message }),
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

// Runs one pure session transition and issues the read it asks for.
const session = (transition: (state: SessionState) => SessionStep) =>
	AppDef.update(($) => {
		const { state, read } = transition({
			shown: $.model.shown,
			observed: $.model.observed,
			listening: $.model.listening,
			reading: $.model.reading,
			readFailure: $.model.readFailure,
		});
		const next = $.evolve({
			shown: state.shown,
			observed: state.observed,
			listening: state.listening,
			reading: state.reading,
			readFailure: state.readFailure,
		});
		return read ? next.run(ReadSession.make()) : next;
	});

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
			today: model.today,
			sidebarOpen: model.sidebarOpen,
			sidebarSheetOpen: model.sidebarSheetOpen,
			messages: {
				retry: AppMessage.ClickedRetry(),
				toggleSidebar: AppMessage.ToggledSidebar(),
				toggleSidebarSheet: AppMessage.ToggledSidebarSheet(),
				dismissSidebarSheet: AppMessage.DismissedSidebarSheet(),
			},
		}),
	subscriptions: () => [
		Subscription.make("todo-file-changes", todoFileChanges),
		Subscription.make("local-date", localDates),
	],
});

export const App = AppNoDeps.pipe(Component.provide(ReadSession.layer));
