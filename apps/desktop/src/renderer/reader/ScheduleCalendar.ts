import { DateTime, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Calendar } from "effect/ui/kit";
import { ChevronLeft, ChevronRight } from "lucide";

import { todoDateSchema } from "@tuxedo/contracts";

import { Icon } from "../shell/icon";
import { iconButton } from "./styles";

// `YYYY-MM-DD` dates are calendar days: as midnight UTC they keep their day in every time zone.
const day = (date: string) => DateTime.makeUnsafe(`${date}T00:00:00Z`);
const validDay = (date: string | null) =>
	date !== null && todoDateSchema.safeParse(date).success ? day(date) : null;

const LAST_DAY = day("9999-12-31");

const ScheduleCalendarMessage = UiSchema.TaggedEnum({
	Picked: { date: Schema.DateTimeUtc },
	RequestedMonth: { month: Schema.DateTimeUtc },
});
const ScheduleCalendarEvents = UiSchema.TaggedEnum({ Chose: { date: Schema.String } });

const dayButton =
	"mx-auto flex size-8 items-center justify-center rounded-md text-xs tabular-nums outline-none transition-colors select-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 data-outside-month:text-muted-foreground/60 data-today:font-semibold data-today:text-primary data-today:ring-1 data-today:ring-primary/40 data-selected:bg-primary data-selected:font-medium data-selected:text-primary-foreground data-selected:hover:bg-primary/90 disabled:pointer-events-none disabled:text-muted-foreground/40 disabled:line-through dark:hover:bg-muted/50";

// An inline month grid whose shown month stays with each open dialog. Pressing a day chooses it.
export const ScheduleCalendar = Html.component({
	name: "ScheduleCalendar",
	props: Schema.Struct({
		value: Schema.NullOr(Schema.String),
		today: Schema.String,
		min: Schema.NullOr(Schema.String),
		disabled: Schema.Boolean,
	}),
	model: Schema.Struct({ month: Schema.DateTimeUtc }),
	message: ScheduleCalendarMessage,
	events: ScheduleCalendarEvents,
	restore: false,
}).make({
	// Opens on the selected date's month, unless deferring has moved past it.
	init: ({ props }) => {
		const { value, min, today } = props;
		const selected = value !== null && validDay(value) !== null && (min === null || value >= min);
		const shown = selected ? value : (min ?? today);
		return { month: DateTime.startOf(day(shown), "month") };
	},
	update: {
		Picked: ($, { date }) =>
			$.emit(ScheduleCalendarEvents.Chose({ date: DateTime.formatIsoDateUtc(date) })),
		RequestedMonth: ($, { month }) => $.evolve({ month }),
	},
	view: (h, model) => {
		const min = validDay(h.props.min);
		return Calendar(h, {
			props: {
				value: validDay(h.props.value),
				month: model.month,
				today: day(h.props.today),
				...(min === null ? {} : { min }),
				max: LAST_DAY,
				disabled: h.props.disabled,
			},
			onEmit: {
				Picked: ({ date }) => ScheduleCalendarMessage.Picked({ date }),
				RequestedMonth: ({ month }) => ScheduleCalendarMessage.RequestedMonth({ month }),
			},
			view: (calendar) => {
				const [month] = calendar.months;
				return calendar.root(h.div.class("grid gap-1")).children(
					h.div.class("flex items-center gap-1").children(
						month.heading(h.h3.class("flex-1 pl-1 text-sm font-medium")).children(month.title),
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
											element: h.th.class("h-6 text-xs font-normal text-muted-foreground"),
											index,
										})
										.children(weekday.short)
								)
							)
						),
						h.tbody(
							month.weeks.map((week) =>
								h.tr
									.key(DateTime.formatIsoDateUtc(week[0]))
									.children(
										week.map((date) =>
											month
												.cell({ element: h.td.class("p-0"), date })
												.children(
													month
														.day({ element: h.button.class(dayButton), date })
														.children(String(DateTime.getPartUtc(date, "day")))
												)
										)
									)
							)
						)
					)
				);
			},
		});
	},
});
