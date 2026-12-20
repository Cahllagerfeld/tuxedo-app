import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html, HtmlKeyboard, HtmlSubscription } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";
import { X } from "lucide";

import { TodoItemSchema, type TodoItem } from "@tuxedo/contracts/todo";

import { Icon } from "../shell/icon";
import { Scrollable } from "../shell/scroll";
import { validDueDate, recurrenceLabel, isDeferred, showFromDate } from "../todoMetadata";
import type { ReaderProjection } from "./projection";
import { ReaderAction, type ReaderOptions } from "./state";
import { iconButton } from "./styles";

const WIDE = "(min-width: 64rem)";
const MIN_WIDTH = 280;
const MAX_WIDTH = 640;
const STEP = 16;

const clamp = (width: number) => Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(width)));

const DetailsPaneMessage = UiSchema.TaggedEnum({
	ChangedViewport: { wide: Schema.Boolean },
	ShowedItem: { item: TodoItemSchema },
	PressedResizer: { x: Schema.Number },
	MovedResizer: { x: Schema.Number },
	ReleasedResizer: {},
	SteppedResizer: { delta: Schema.Number },
});

// Owns the viewport breakpoint and the pane width, so a drag re-renders only this instance.
// It keeps the last item it showed, so the pane still has content while it slides closed.
const DetailsPane = Html.component({
	name: "DetailsPane",
	props: Schema.Struct({ item: Schema.NullOr(TodoItemSchema) }),
	model: Schema.Struct({
		wide: Schema.Boolean,
		width: Schema.Number,
		drag: Schema.NullOr(Schema.Struct({ x: Schema.Number, width: Schema.Number })),
		shown: Schema.NullOr(TodoItemSchema),
	}),
	message: DetailsPaneMessage,
	restore: false,
}).make({
	init: ({ props }) => ({ wide: true, width: 352, drag: null, shown: props.item }),
	onPropsChange: ({ item }) =>
		item === null ? undefined : DetailsPaneMessage.ShowedItem({ item }),
	update: {
		ChangedViewport: ($, { wide }) => $.evolve({ wide, drag: null }),
		ShowedItem: ($, { item }) => $.evolve({ shown: item }),
		PressedResizer: ($, { x }) => $.evolve({ drag: { x, width: $.model.width } }),
		MovedResizer: ($, { x }) => {
			const { drag } = $.model;
			return drag === null ? $.model : $.evolve({ width: clamp(drag.width + drag.x - x) });
		},
		ReleasedResizer: ($) => $.evolve({ drag: null }),
		SteppedResizer: ($, { delta }) => $.evolve({ width: clamp($.model.width + delta) }),
	},
	subscriptions: () => [
		HtmlSubscription.onMediaQuery(WIDE, (wide) => DetailsPaneMessage.ChangedViewport({ wide })),
	],
	parts: (p, model) => {
		const open = p.props.item !== null;
		// Capped at half the row the pane shares with the List, which is its size container.
		const width = `min(${model.width}px, 50cqw)`;
		return {
			wide: model.wide,
			item: p.props.item ?? model.shown,
			// A column whose width slides, with the pane at full width inside, so its content doesn't reflow.
			frame: p.part("div", (b) =>
				b
					.class(
						"flex shrink-0 justify-start overflow-hidden transition-[width,visibility] duration-200 ease-out",
						model.drag !== null && "transition-none",
						!open && "invisible [interactivity:inert]"
					)
					.style({ width: open ? `calc(${width} + 1px)` : "0px" })
			),
			pane: p.part("aside", (b) => b.style({ width })),
			resizer: p.part("div", (b) =>
				b
					.attrs({
						role: "separator",
						tabindex: "0",
						"aria-label": "Resize details",
						"aria-orientation": "vertical",
						"aria-valuemin": `${MIN_WIDTH}`,
						"aria-valuemax": `${MAX_WIDTH}`,
						"aria-valuenow": `${model.width}`,
						"data-dragging": model.drag === null ? undefined : "",
					})
					.on(
						"pointerdown",
						({ button, x }) =>
							button === 0 ? DetailsPaneMessage.PressedResizer({ x }) : undefined,
						{ capturePointer: true, preventDefault: true }
					)
					.on("pointermove", ({ x }) =>
						model.drag === null ? undefined : DetailsPaneMessage.MovedResizer({ x })
					)
					.on("pointerup", DetailsPaneMessage.ReleasedResizer())
					.on("pointercancel", DetailsPaneMessage.ReleasedResizer())
					.on(
						"keydown",
						HtmlKeyboard.shortcuts([
							{ key: "ArrowLeft", message: DetailsPaneMessage.SteppedResizer({ delta: STEP }) },
							{ key: "ArrowRight", message: DetailsPaneMessage.SteppedResizer({ delta: -STEP }) },
						]),
						{ preventDefault: true }
					)
			),
		};
	},
});

const projectClass = "text-(--priority-b)";
const contextClass = "text-(--priority-c)";
const hiddenMetadata = new Set(["due", "t", "rec", "tuxedo-generated"]);

type Builder<M, K extends keyof HTMLElementTagNameMap> = Html.Element<
	M,
	never,
	Html.EventsOf<K>,
	HTMLElementTagNameMap[K],
	K
>;

const Field = <M>(h: Html.H<M>, label: string, value: string | Builder<M, "dd">) =>
	h.div
		.class("grid grid-cols-[6rem_1fr] gap-3")
		.children(
			h.dt.class("text-muted-foreground").children(label),
			typeof value === "string" ? h.dd.class("min-w-0 break-words").children(value) : value
		);

const Invalid = <M>(h: Html.H<M>, value: string, problem: string) =>
	h.dd
		.class("min-w-0 break-all text-destructive")
		.children(value, h.p.class("mt-1 text-xs").children(problem));

const Tags = <M>(h: Html.H<M>, values: readonly string[], className: string) =>
	h.dd
		.class("flex min-w-0 flex-wrap gap-1.5")
		.children(
			[...new Set(values)].map((value) =>
				h.span
					.key(value)
					.class("max-w-full rounded-md bg-muted px-2 py-1 font-mono text-xs break-all", className)
					.children(value)
			)
		);

const RawLine = <M>(h: Html.H<M>, todo: TodoItem, fileName: string) => {
	const projects = new Set(todo.projects.map((value) => `+${value}`));
	const contexts = new Set(todo.contexts.map((value) => `@${value}`));
	const metadata = new Set(todo.edit.metadata);
	return h.section
		.class("border-t pt-5")
		.attr("aria-label", "Raw line")
		.children(
			h.h3.class("text-sm font-medium").children("Raw line"),
			h.p
				.class("mt-1 mb-3 text-xs break-all text-muted-foreground")
				.children(`${fileName} · line ${todo.line_number}`),
			h.code
				.class(
					"block rounded-lg border bg-muted/40 p-4 font-mono text-xs leading-6 break-words whitespace-pre-wrap select-text"
				)
				.children(
					todo.raw.split(/(\p{White_Space}+)/u).map((token, index) =>
						h.span
							.key(`${index}`)
							.class(
								projects.has(token)
									? projectClass
									: contexts.has(token)
										? contextClass
										: metadata.has(token) && "text-muted-foreground"
							)
							.children(token)
					)
				)
		);
};

const DetailsBody = <M>(
	h: Html.H<M>,
	todo: TodoItem,
	options: {
		readonly today: string;
		readonly fileName: string;
		readonly title: Builder<M, "h2">;
		readonly close: Builder<M, "button">;
	}
) => {
	const due = todo.metadata.due;
	const showFrom = todo.metadata.t;
	const recurrence = recurrenceLabel(todo.metadata.rec);
	const showFromValid = showFromDate(todo);
	return h.div.class("relative flex min-h-0 flex-1 flex-col").children(
		options.close
			.class(iconButton, "absolute top-3 right-3 z-10")
			.attrs({ type: "button", "aria-label": "Close details" })
			.children(Icon(h, X)),
		Scrollable(h, { content: "space-y-6 p-6", tabStop: true }, [
			options.title
				.class("pr-10 text-lg leading-relaxed font-medium break-words")
				.children(todo.description),
			h.dl.class("space-y-4 text-sm").children(
				Field(h, "Status", todo.completed ? "Completed" : "Open"),
				todo.priority !== null && Field(h, "Priority", `(${todo.priority})`),
				due !== undefined &&
					Field(h, "Due", validDueDate(due) === null ? Invalid(h, due, "Not a valid date") : due),
				showFrom !== undefined &&
					Field(
						h,
						"Show from",
						showFromValid === null
							? Invalid(h, showFrom, "Invalid or unsupported Show from")
							: `${showFromValid}${isDeferred(todo, options.today) ? " · Deferred" : ""}`
					),
				todo.projects.length > 0 &&
					Field(
						h,
						"Projects",
						Tags(
							h,
							todo.projects.map((value) => `+${value}`),
							projectClass
						)
					),
				todo.contexts.length > 0 &&
					Field(
						h,
						"Contexts",
						Tags(
							h,
							todo.contexts.map((value) => `@${value}`),
							contextClass
						)
					),
				todo.creation_date !== null && Field(h, "Created", todo.creation_date),
				todo.completion_date !== null && Field(h, "Completed", todo.completion_date),
				todo.metadata.rec !== undefined &&
					Field(
						h,
						"Recurrence",
						recurrence === null
							? Invalid(h, todo.metadata.rec, "Unsupported recurrence")
							: recurrence
					),
				Object.entries(todo.metadata)
					.filter(([key]) => !hiddenMetadata.has(key))
					.map(([key, value]) =>
						h.div
							.key(`metadata-${key}`)
							.class("grid grid-cols-[6rem_1fr] gap-3")
							.children(
								h.dt.class("font-mono break-all text-muted-foreground").children(key),
								h.dd.class("break-all").children(value)
							)
					)
			),
			RawLine(h, todo, options.fileName),
		])
	);
};

export const Details = <M>(h: Html.H<M>, reader: ReaderProjection, options: ReaderOptions<M>) => {
	const open = reader.details !== null;
	const close = options.change(ReaderAction.ClosedDetails());
	return DetailsPane(h, {
		props: { item: reader.details },
		view: (pane) => {
			const item = pane.item;
			return h.div.class("contents").children(
				// Mounted while wide even when empty, so the first open slides too.
				pane.wide &&
					pane.frame(h.div.key("details-frame")).children(
						item !== null && [
							pane.resizer(
								h.div.class(
									"relative w-px shrink-0 cursor-col-resize touch-none bg-border outline-none after:absolute after:inset-y-0 after:-left-1 after:w-2 hover:bg-ring focus-visible:bg-ring data-dragging:bg-ring"
								)
							),
							pane
								.pane(
									h.aside
										.class("flex min-h-0 shrink-0 flex-col bg-background")
										.attr("aria-label", "Todo item details")
										.on("keydown", HtmlKeyboard.shortcuts([{ key: "Escape", message: close }]))
								)
								.children(
									DetailsBody(h, item, {
										today: options.today,
										fileName: reader.fileName,
										title: h.h2,
										close: h.button.on("click", close),
									})
								),
						]
					),
				Dialog(h, {
					props: { open: open && !pane.wide },
					onEmit: {
						RequestedOpen: () => undefined,
						RequestedClose: () => close,
						Settled: () => undefined,
					},
					view: (dialog) =>
						h.div.class("contents").children(
							item !== null &&
								dialog.portal(h.div)?.children(
									dialog.backdrop(
										h.div.class(
											"fixed inset-0 z-50 bg-black/10 transition-opacity duration-200 ease-out supports-backdrop-filter:backdrop-blur-xs data-ending-style:opacity-0 data-starting-style:opacity-0"
										)
									),
									dialog
										.viewport(h.div.class("fixed inset-y-0 right-0 z-50 flex w-full max-w-sm"))
										.children(
											dialog
												.popup(
													h.div.class(
														"flex min-h-0 w-full flex-col border-l border-border bg-background shadow-lg outline-none transition-transform duration-200 ease-out data-ending-style:translate-x-full data-starting-style:translate-x-full"
													)
												)
												.children(
													DetailsBody(h, item, {
														today: options.today,
														fileName: reader.fileName,
														title: dialog.title(h.h2),
														close: dialog.close(h.button),
													})
												)
										)
								)
						),
				})
			);
		},
	});
};
