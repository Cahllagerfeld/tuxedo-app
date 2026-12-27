import { Effect, Schema, Stream } from "effect";
import { Command, Component, Subscription, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";

import { quickAddLineRequestSchema, type DesktopResponse } from "@tuxedo/contracts";

import { draftGuard } from "../draftGuard";
import { focusOn, placeCaret, QuickAdd } from "../editor/Editor";
import { Draft, EditorAction } from "../editor/state";
import { changedDraft, completionOf, draftStatus } from "../editor/transitions";
import { localToday } from "../localDates";
import { activeWorkspace, activeWorkspaceId, Confirmed, isReady, opaque } from "../session/state";
import { WorkspaceDot } from "../shell/ui";
import { QuickAddHost } from "./QuickAddHost";

const UNCERTAIN =
	"Tuxedo could not confirm whether this was saved. Check the List before adding it again.";

const NO_FILE = "No Todo file is open. Open one in Tuxedo, then add this item.";

const Message = UiSchema.TaggedEnum({
	Opened: { confirmed: Confirmed, today: Schema.String },
	ChangedEditor: { action: EditorAction },
	Answered: { reply: opaque<DesktopResponse<"quickAddLine">>() },
	Failed: {},
	/** Hides the panel and keeps its text for the next time it opens. */
	ClickedAway: {},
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
	if (draft === null || draftStatus(draft) !== "dirty") return $.model;
	if (workspaceId === null) return failed($.model, NO_FILE);
	const parsed = quickAddLineRequestSchema.safeParse({ workspaceId, raw: draft.text });
	if (!parsed.success)
		return failed($.model, parsed.error.issues[0]?.message ?? "Enter a valid Todo item.");
	return $.set({
		...$.model,
		draft: { ...draft, error: null, submitted: 1, completion: null },
	}).run(AddLine.make(parsed.data));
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
			$.set({ ...$.model, shown: confirmed, today }).run(focusOn("quickAdd")),
		ChangedEditor: ($, { action }) => {
			switch (action._tag) {
				case "Submitted":
					return $.combine(submit);
				case "Discarded":
					return $.combine(close);
				case "ChangedText":
				case "MovedCaret":
				case "Scrolled":
				case "HighlightedSuggestion":
				case "AcceptedSuggestion":
				case "DismissedSuggestions":
				case "InvalidInput": {
					const { state, focus, caret } = changedDraft($.model, action);
					return $.set(state).run(
						...(focus === undefined ? [] : [focusOn(focus)]),
						...(focus === undefined || caret === undefined ? [] : [placeCaret(focus, caret)])
					);
				}
				default:
					// The remaining actions belong to the List.
					return $.model;
			}
		},
		Answered: ($, { reply }) =>
			reply.status === "applied" ? { ...$.model, draft: null } : failed($.model, reply.message),
		Failed: ($) => failed($.model, UNCERTAIN),
		ClickedAway: ($) => $.run(Dismiss.make({})),
	},
	view: (h, model) => {
		if (model.shown === null) return h.main();
		// Unsaved text stays reachable after its Todo file closes.
		const workspace = isReady(model.shown) ? activeWorkspace(model.shown) : undefined;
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
							...completionOf(model),
							saving,
							canSubmit: !saving,
							send: (action) => Message.ChangedEditor({ action }),
						},
						{ hint: "Esc" }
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
			{
				key: "Escape",
				message: Message.ChangedEditor({ action: EditorAction.Discarded() }),
				whileTyping: true,
			},
		]),
		draftGuard(draftStatus(model.draft)),
	],
}).pipe(Component.provide(AddLine.layer), Component.provide(Dismiss.layer));
