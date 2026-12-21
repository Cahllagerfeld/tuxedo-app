import { HtmlKeyboard, type Html } from "effect/ui/html";
import { Dialog, Toolbar } from "effect/ui/kit";
import { Check } from "lucide";

import { dateSuggestions } from "../editor/dateSuggestions";
import { EditorAction } from "../editor/state";
import { Icon } from "../shell/icon";
import { dialogBackdrop, dialogViewport, outlineButton, primaryButton } from "../shell/ui";
import type { ReaderProjection } from "./projection";
import { ReturnDialogFocus } from "./rowNavigation";
import { ReaderAction, sameTarget, targetOf, type ReaderOptions } from "./state";
import { ghost, input } from "./styles";

const DAY_MS = 86_400_000;
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });
const weekdayOf = (date: string) => weekday.format(new Date(`${date}T00:00:00Z`));
const nextDay = (date: string) =>
	new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

const copy = {
	due: { title: "Set due date", current: "Due", clear: "Clear due date" },
	t: { title: "Defer until", current: "Show from", clear: "Clear Show from" },
} as const;

// Open from a row's D or S, or its menu. The first suggestion takes focus, so D then Enter sets
// today and S then Enter defers until tomorrow. Arrow keys move through the suggestions.
export const ScheduleDialog = <M>(
	h: Html.H<M>,
	reader: ReaderProjection,
	options: ReaderOptions<M>
) => {
	const { scheduling } = options.state;
	const { editor, today } = options;
	const item =
		scheduling === null
			? undefined
			: reader.visible.find((candidate) => sameTarget(scheduling.target, targetOf(candidate)));
	const open = scheduling !== null && item !== undefined;
	const field = scheduling?.field ?? "due";
	const text = copy[field];
	const current = item?.metadata[field];
	// Deferring needs a future date: Show from today hides nothing.
	const earliest = field === "t" ? nextDay(today) : null;
	const suggestions = open
		? dateSuggestions(today, "").filter(({ date }) => field === "due" || date > today)
		: [];
	const disabled = !options.canWrite;
	const schedule = (date: string | null) =>
		scheduling === null || disabled
			? undefined
			: editor.send(EditorAction.Scheduled({ target: scheduling.target, field, date }));
	const close = options.change(ReaderAction.ClosedSchedule());
	return Dialog(h, {
		key: "schedule-todo",
		props: { open },
		onEmit: (event) => (event._tag === "RequestedClose" ? close : undefined),
		view: (dialog) =>
			h.div.class("contents").children(
				dialog.portal(h.div)?.children(
					dialog.backdrop(h.div.class(dialogBackdrop, "z-50")),
					dialog.viewport(h.div.class(dialogViewport, "z-50")).children(
						dialog
							.popup(
								h.div.class(
									"grid w-full max-w-xs gap-4 rounded-xl border border-border bg-background p-4 text-sm text-foreground shadow-lg outline-none [app-region:no-drag]"
								)
							)
							.onMount(ReturnDialogFocus({ line: scheduling?.target.line ?? -1 }))
							.children(
								h.div.class("grid min-w-0 gap-1").children(
									dialog.title(h.h2.class("text-base font-medium")).children(text.title),
									dialog
										.description(h.p.class("truncate text-muted-foreground"))
										.attr("title", item?.raw ?? "")
										.children(
											item?.description ?? "",
											current !== undefined &&
												h.span.class("block text-xs").children(`${text.current} ${current}`)
										)
								),
								Toolbar(h, {
									key: "schedule-suggestions",
									props: {
										orientation: "vertical",
										loopFocus: true,
										items: suggestions.map(({ date }) => ({ value: date, disabled })),
									},
									view: (toolbar) =>
										toolbar
											.root(h.div.class("-mx-1 grid gap-0.5"))
											.attr("aria-label", "Suggested dates")
											.children(
												suggestions.map(({ label, date }, index) => {
													const choose = schedule(date);
													const button = toolbar
														.button({ element: h.button, value: date })
														.key(date)
														.class(
															ghost,
															"h-8 justify-start px-2 text-left data-disabled:opacity-50"
														)
														.attrs({ type: "button", "aria-current": `${date === current}` })
														.on("click", () => choose)
														// Enter chooses on keydown, so its native click can't land after the dialog closes.
														.on(
															"keydown",
															HtmlKeyboard.shortcuts(
																choose === undefined ? [] : [{ key: "Enter", message: choose }]
															),
															{ preventDefault: true }
														)
														.children(
															h.span.class("flex-1").children(label),
															h.span
																.class("text-xs text-muted-foreground tabular-nums")
																.children(
																	h.time
																		.attr("datetime", date)
																		.children(`${weekdayOf(date)} ${date}`)
																),
															h.span
																.class("flex size-3.5 items-center")
																.children(date === current && Icon(h, Check, "size-3.5"))
														);
													return index === 0 ? dialog.initialFocus(button) : button;
												})
											),
								}),
								h.form
									.class("flex items-center gap-2")
									// The browser checks required and min before submitting, and yields only full dates.
									.on("submit", ({ fields }) =>
										fields.date === undefined || fields.date === ""
											? undefined
											: schedule(fields.date)
									)
									.children(
										h.input
											.class(input, "h-8 flex-1 tabular-nums")
											.attrs({
												type: "date",
												name: "date",
												required: "",
												"aria-label": `Custom ${field === "t" ? "Show from date" : "due date"}`,
												...(earliest === null ? {} : { min: earliest }),
												max: "9999-12-31",
											})
											.disabled(disabled),
										h.button
											.class(primaryButton)
											.attr("type", "submit")
											.disabled(disabled)
											.children("Set")
									),
								h.div.class("flex justify-end gap-2").children(
									current !== undefined &&
										h.button
											.class(outlineButton, "mr-auto")
											.attr("type", "button")
											.disabled(disabled)
											.on("click", () => schedule(null))
											.children(text.clear),
									dialog.close(h.button.class(outlineButton)).children("Cancel")
								)
							)
					)
				)
			),
	});
};
