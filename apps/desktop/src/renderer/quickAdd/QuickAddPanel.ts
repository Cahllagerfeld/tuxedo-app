import { Effect, Schema, Stream } from "effect";
import { Command, Component, Subscription, UiSchema } from "effect/ui";
import { Html, HtmlCommand, HtmlSubscription } from "effect/ui/html";

import {
	quickAddLineRequestSchema,
	type ConfirmedSession,
	type DesktopResponse,
} from "@tuxedo/contracts";

import { draftGuard } from "../draftGuard";
import { QuickAdd, quickAddRef } from "../editor/Editor";
import { Draft, EditorAction } from "../editor/state";
import {
	changedEditor,
	completionOf,
	draftStatus,
	type EditorModel,
	type EditorStep,
} from "../editor/transitions";
import { localToday } from "../localDates";
import { initialReader } from "../reader/state";
import { activeWorkspaceId, initialSession, isReady } from "../session/state";
import { WorkspaceDot } from "../shell/ui";
import { QuickAddHost } from "./QuickAddHost";

const UNCERTAIN =
	"Tuxedo could not confirm whether this was saved. Check the List before adding it again.";

const opaque = <A>() =>
	Schema.declare((value: unknown): value is A => typeof value === "object" && value !== null);
const Confirmed = opaque<ConfirmedSession>();

const Message = UiSchema.TaggedEnum({
	Opened: { confirmed: Confirmed, today: Schema.String },
	ChangedEditor: { action: EditorAction },
	Answered: { reply: opaque<DesktopResponse<"quickAddLine">>() },
	Failed: {},
	/** Hides the panel and keeps its text for the next time it opens. */
	ClickedAway: {},
	PressedEscape: {},
});
type Message = typeof Message.Type;

const Model = Schema.Struct({
	shown: Schema.NullOr(Confirmed),
	today: Schema.String,
	draft: Schema.NullOr(Draft),
});
type Model = typeof Model.Type;

class AddLine extends Command.Service<AddLine>()("tuxedo/renderer/quickAdd/AddLine", {
	args: { workspaceId: Schema.String, raw: Schema.String },
	success: Message,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const host = yield* QuickAddHost;
			return (request) =>
				host.add(request).pipe(
					Effect.match({
						onSuccess: (reply) => Message.Answered({ reply }),
						onFailure: () => Message.Failed(),
					})
				);
		})
	);
}

class Dismiss extends Command.Service<Dismiss>()("tuxedo/renderer/quickAdd/Dismiss", {
	args: {},
	success: Schema.Never,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const host = yield* QuickAddHost;
			return () => Effect.andThen(host.dismiss, Effect.never);
		})
	);
}

const editorModel = (model: Model): EditorModel => ({
	...initialSession,
	...model,
	reader: initialReader,
});

const Definition = Html.component({
	name: "QuickAddPanel",
	props: Schema.Struct({}),
	model: Model,
	message: Message,
});

const failed = (model: Model, error: string): Model =>
	model.draft === null
		? model
		: { ...model, draft: { ...model.draft, submitted: null, error, completion: null } };

const close = Definition.update(($) =>
	draftStatus($.model.draft) === "saving"
		? $.model
		: $.set({ ...$.model, draft: null }).run(Dismiss.make({}))
);

const submit = Definition.update(($) => {
	const { draft, shown } = $.model;
	const workspaceId = activeWorkspaceId(shown);
	if (draft === null || draftStatus(draft) !== "dirty" || workspaceId === null) return $.model;
	const parsed = quickAddLineRequestSchema.safeParse({ workspaceId, raw: draft.text });
	if (!parsed.success)
		return failed($.model, parsed.error.issues[0]?.message ?? "Enter a valid Todo item.");
	return $.set({
		...$.model,
		draft: { ...draft, error: null, submitted: 1, completion: null },
	}).run(AddLine.make(parsed.data));
});

const edit = (action: EditorAction) =>
	Definition.update(($) => {
		const { state, focus, caret }: EditorStep<EditorModel> = changedEditor(
			editorModel($.model),
			action
		);
		return $.set({ ...$.model, draft: state.draft }).run(
			...(focus === undefined ? [] : [HtmlCommand.focus(quickAddRef, () => Component.noop)]),
			...(caret === undefined
				? []
				: [HtmlCommand.select(quickAddRef, () => Component.noop, { start: caret })])
		);
	});

const opened = Stream.unwrap(
	Effect.gen(function* () {
		return (yield* QuickAddHost).opened;
	})
).pipe(Stream.map((confirmed) => Message.Opened({ confirmed, today: localToday() })));

export const QuickAddPanel = Definition.make({
	init: () => ({ shown: null, today: localToday(), draft: null }),
	update: {
		Opened: ($, { confirmed, today }) =>
			$.set({ ...$.model, shown: confirmed, today }).run(
				HtmlCommand.focus(quickAddRef, () => Component.noop)
			),
		ChangedEditor: ($, { action }) =>
			$.combine(
				action._tag === "Submitted" ? submit : action._tag === "Discarded" ? close : edit(action)
			),
		Answered: ($, { reply }) =>
			reply.status === "applied" ? { ...$.model, draft: null } : failed($.model, reply.message),
		Failed: ($) => failed($.model, UNCERTAIN),
		ClickedAway: ($) => $.run(Dismiss.make({})),
		PressedEscape: close,
	},
	view: (h, model) => {
		if (!isReady(model.shown)) return h.main();
		const { catalogue } = model.shown.session;
		const workspace = catalogue.workspaces.find(({ id }) => id === catalogue.active_workspace_id);
		const saving = draftStatus(model.draft) === "saving";
		return h.main.class("fixed inset-0 p-5").children(
			h.div
				.class("absolute inset-0")
				.attr("aria-hidden", "true")
				.on("mousedown", () => Message.ClickedAway()),
			h.div
				.class(
					"relative rounded-xl border border-border bg-background text-sm text-foreground shadow-lg"
				)
				.children(
					QuickAdd(
						h,
						{
							draft: model.draft,
							...completionOf(editorModel(model)),
							saving,
							canSubmit: !saving,
							send: (action) => Message.ChangedEditor({ action }),
						},
						"Esc"
					),
					workspace !== undefined &&
						h.p
							.class("flex h-8 min-w-0 items-center gap-2 px-4 text-xs text-muted-foreground")
							.children(
								WorkspaceDot(h, workspace, "size-2"),
								h.span.class("truncate").children(`Adds to ${workspace.name}`)
							)
				)
		);
	},
	subscriptions: ({ model }) => [
		Subscription.make("quick-add-opened", opened),
		HtmlSubscription.shortcuts([
			{ key: "Escape", message: Message.PressedEscape(), whileTyping: true },
		]),
		draftGuard(draftStatus(model.draft)),
	],
}).pipe(Component.provide(AddLine.layer), Component.provide(Dismiss.layer));
