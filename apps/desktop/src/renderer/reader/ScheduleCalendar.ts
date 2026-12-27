import { DateTime, Effect, Schema } from "effect";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Calendar, Popover } from "effect/ui/kit";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide";

import { todoDateSchema } from "@tuxedo/contracts";

import { Icon } from "../shell/icon";
import { menuPositioner } from "../shell/ui";
import { iconButton, input } from "./styles";

// `YYYY-MM-DD` dates are calendar days: as midnight UTC they keep their day in every time zone.
const day = (date: string) => DateTime.makeUnsafe(`${date}T00:00:00Z`);
const validDay = (date: string | null) =>
	date !== null && todoDateSchema.safeParse(date).success ? day(date) : null;

const LAST_DAY = day("9999-12-31");
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });
export const weekdayOf = (date: string) => weekday.format(new Date(`${date}T00:00:00Z`));
const longDay = new Intl.DateTimeFormat("en-GB", {
	weekday: "short",
	day: "numeric",
	month: "long",
	timeZone: "UTC",
});
export const longDayOf = (date: string) => longDay.format(new Date(`${date}T00:00:00Z`));

type Props = {
	readonly value: string | null;
	readonly today: string;
	readonly min: string | null;
};

// The day the calendar opens on: the selected date, unless deferring has moved past it.
const opening = ({ value, today, min }: Props) =>
	value !== null && validDay(value) !== null && (min === null || value >= min)
		? value
		: (min ?? today);
const monthOf = (props: Props) => DateTime.startOf(day(opening(props)), "month");

// A short window caps the popup, which then scrolls: keep the focused day and its ring in view,
// once the popup has its size and whenever focus moves to another day.
const RING = 4;
const RevealFocus = Mount.make("RevealFocus", { args: {} }, (popup: HTMLElement) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const reveal = () => {
				const day = document.activeElement;
				if (!(day instanceof HTMLElement) || day === popup || !popup.contains(day)) return;
				const box = popup.getBoundingClientRect();
				const rect = day.getBoundingClientRect();
				const below = rect.bottom + RING - (box.bottom - popup.clientTop);
				const above = box.top + popup.clientTop - (rect.top - RING);
				if (below > 0) popup.scrollTop += below;
				else if (above > 0) popup.scrollTop -= above;
			};
			const controller = new AbortController();
			popup.addEventListener("focusin", () => requestAnimationFrame(reveal), {
				signal: controller.signal,
			});
			const frame = requestAnimationFrame(reveal);
			return { controller, frame };
		}),
		({ controller, frame }) =>
			Effect.sync(() => {
				cancelAnimationFrame(frame);
				controller.abort();
			})
	).pipe(Effect.andThen(Effect.never))
);

const ScheduleCalendarMessage = UiSchema.TaggedEnum({
	RequestedOpen: {},
	RequestedClose: {},
	Picked: { date: Schema.DateTimeUtc },
	RequestedMonth: { month: Schema.DateTimeUtc },
});
const ScheduleCalendarEvents = UiSchema.TaggedEnum({ Chose: { date: Schema.String } });

// Today is underlined, the selected day filled, so both stay readable together and leave the
// focus ring alone.
const dayButton =
	"mx-auto flex size-8 items-center justify-center rounded-md text-xs tabular-nums outline-none transition-colors select-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-card data-outside-month:text-muted-foreground/60 data-today:font-semibold data-today:underline data-today:decoration-2 data-today:underline-offset-4 data-selected:bg-primary data-selected:font-medium data-selected:text-primary-foreground data-selected:hover:bg-primary/90 disabled:pointer-events-none disabled:text-muted-foreground/40 disabled:line-through dark:hover:bg-muted/50";

// A full-width button showing the date, or "Pick a date…", that opens a month calendar in a popup.
// The shown month stays with each open dialog, and pressing a day chooses it and closes the popup.
export const ScheduleCalendar = Html.component({
	name: "ScheduleCalendar",
	props: Schema.Struct({
		value: Schema.NullOr(Schema.String),
		today: Schema.String,
		min: Schema.NullOr(Schema.String),
		disabled: Schema.Boolean,
		label: Schema.String,
	}),
	model: Schema.Struct({ open: Schema.Boolean, month: Schema.DateTimeUtc }),
	message: ScheduleCalendarMessage,
	events: ScheduleCalendarEvents,
	restore: false,
}).make({
	init: ({ props }) => ({ open: false, month: monthOf(props) }),
	update: {
		RequestedOpen: ($) => $.evolve({ open: true, month: monthOf($.props) }),
		RequestedClose: ($) => $.evolve({ open: false }),
		Picked: ($, { date }) =>
			$.evolve({ open: false }).emit(
				ScheduleCalendarEvents.Chose({ date: DateTime.formatIsoDateUtc(date) })
			),
		RequestedMonth: ($, { month }) => $.evolve({ month }),
	},
	view: (h, model) => {
		const { value, label } = h.props;
		const min = validDay(h.props.min);
		const focus = opening(h.props);
		return Popover(h, {
			props: {
				open: model.open,
				side: "bottom",
				align: "start",
				sideOffset: 4,
				collisionPadding: 8,
			},
			onEmit: {
				RequestedOpen: () => ScheduleCalendarMessage.RequestedOpen(),
				RequestedClose: () => ScheduleCalendarMessage.RequestedClose(),
				Settled: () => undefined,
			},
			view: (popover) =>
				h.div.class("contents").children(
					popover
						.trigger({ element: h.button })
						.class(input, "flex items-center gap-2 text-left data-popup-open:border-ring")
						.attr("type", "button")
						.disabled(h.props.disabled)
						.children(
							Icon(h, CalendarDays, "size-4 shrink-0 text-muted-foreground"),
							h.span.class("sr-only").children(`${label}: `),
							value === null
								? h.span.class("text-muted-foreground").children("Pick a date…")
								: h.span
										.class("truncate tabular-nums")
										.children(validDay(value) === null ? value : `${weekdayOf(value)} ${value}`)
						),
					popover.portal(h.div)?.children(
						popover.positioner(h.div.class(menuPositioner)).children(
							popover
								.popup(
									h.div.class(
										"max-h-(--available-height) w-64 overflow-y-auto rounded-lg border border-border bg-card p-2 text-card-foreground shadow-md outline-none [app-region:no-drag]"
									)
								)
								.attr("aria-label", label)
								.onMount(RevealFocus({}))
								.children(
									Calendar(h, {
										props: {
											value: validDay(value),
											month: model.month,
											today: day(h.props.today),
											...(min === null ? {} : { min }),
											max: LAST_DAY,
											disabled: h.props.disabled,
										},
										onEmit: {
											Picked: ({ date }) => ScheduleCalendarMessage.Picked({ date }),
											RequestedMonth: ({ month }) =>
												ScheduleCalendarMessage.RequestedMonth({ month }),
										},
										view: (calendar) => {
											const [month] = calendar.months;
											return calendar.root(h.div.class("grid gap-1")).children(
												h.div.class("flex items-center gap-1").children(
													month
														.heading(h.h3.class("flex-1 pl-1 text-sm font-medium"))
														.children(month.title),
													calendar
														.previous(h.button.class(iconButton, "size-7 text-muted-foreground"))
														.attr("aria-label", "Previous month")
														.children(Icon(h, ChevronLeft, "size-4")),
													calendar
														.next(h.button.class(iconButton, "size-7 text-muted-foreground"))
														.attr("aria-label", "Next month")
														.children(Icon(h, ChevronRight, "size-4"))
												),
												month.grid(h.table.class("w-full border-collapse")).children(
													h.thead(
														h.tr(
															calendar.weekdays.map((weekday, index) =>
																calendar
																	.weekday({
																		element: h.th.class(
																			"h-6 text-xs font-normal text-muted-foreground"
																		),
																		index,
																	})
																	.children(weekday.short)
															)
														)
													),
													h.tbody(
														month.weeks.map((week) =>
															h.tr.key(DateTime.formatIsoDateUtc(week[0])).children(
																week.map((date) => {
																	const button = month
																		.day({ element: h.button.class(dayButton), date })
																		.children(String(DateTime.getPartUtc(date, "day")));
																	return month
																		.cell({ element: h.td.class("p-0"), date })
																		.children(
																			DateTime.formatIsoDateUtc(date) === focus
																				? popover.initialFocus(button)
																				: button
																		);
																})
															)
														)
													)
												)
											);
										},
									})
								)
						)
					)
				),
		});
	},
});
