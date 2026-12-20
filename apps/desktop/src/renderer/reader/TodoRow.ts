import type { TodoItem } from "@tuxedo/contracts/todo";
import type { Html } from "effect/ui/html";
import { CalendarDays, Check, Clock, Repeat, TriangleAlert } from "lucide";
import { dueCategory, validDueDate } from "#lib/modules/todo/domain/todo-due.ts";
import { recurrenceLabel } from "#lib/modules/todo/domain/todo-recurrence.ts";
import { isDeferred, showFromDate } from "#lib/modules/todo/domain/todo-threshold.ts";
import { Icon } from "../shell/icon";

const priorityClass: Record<string, string> = {
	A: "bg-(--priority-a-muted) text-(--priority-a)",
	B: "bg-(--priority-b-muted) text-(--priority-b)",
	C: "bg-(--priority-c-muted) text-(--priority-c)",
};

const badge =
	"inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-4xl border px-2 py-0.5 text-xs font-medium whitespace-nowrap";
const overflowBadge =
	"inline-flex h-4 shrink-0 items-center rounded-4xl border border-current/20 bg-current/5 px-1.5 text-xs font-normal text-inherit tabular-nums";

// A warning that only explains itself: no tooltip trigger, so nothing focusable pretends to act.
const Warning = <M>(h: Html.H<M>, label: string) =>
	h.span
		.class("shrink-0 rounded text-destructive")
		.attrs({ role: "img", "aria-label": label, title: label })
		.children(Icon(h, TriangleAlert, "size-3.5"));

const Tags = <M>(h: Html.H<M>, todo: TodoItem) => {
	const projects = [...new Set(todo.projects)];
	const contexts = [...new Set(todo.contexts)];
	const groups = [
		{ label: "Projects", prefix: "+", values: projects, limit: contexts.length ? 1 : 2 },
		{ label: "Contexts", prefix: "@", values: contexts, limit: projects.length ? 1 : 2 },
	].filter((group) => group.values.length > 0);
	return h.div
		.class(
			"hidden max-w-[25%] min-w-0 shrink items-center gap-2 overflow-hidden font-mono text-xs text-muted-foreground sm:flex"
		)
		.children(
			groups.map((group) => {
				const rest = group.values.slice(group.limit);
				return h.div
					.key(group.label)
					.class("flex min-w-0 items-center gap-1", group.prefix === "+" && "text-(--priority-b)")
					.children(
						group.values
							.slice(0, group.limit)
							.map((value) =>
								h.span
									.key(value)
									.class("min-w-0 truncate")
									.attr("title", `${group.prefix}${value}`)
									.children(`${group.prefix}${value}`)
							),
						rest.length > 0 &&
							h.span
								.class(overflowBadge)
								.attrs({
									title: rest.map((value) => `${group.prefix}${value}`).join(" "),
									"aria-label": `${rest.length} more ${group.label}`,
								})
								.children(`+${rest.length}`)
					);
			})
		);
};

const ShowFrom = <M>(h: Html.H<M>, todo: TodoItem, today: string) => {
	const date = showFromDate(todo);
	if (date === null)
		return Warning(h, `Invalid or unsupported Show from: ${todo.metadata.t ?? ""}`);
	const deferred = isDeferred(todo, today);
	return h.div.class("max-w-[40%] min-w-8 shrink").children(
		h.span
			.class(
				"inline-flex max-w-full items-center gap-1.5 text-xs text-muted-foreground tabular-nums"
			)
			.attr("title", `Show from ${date}${deferred ? " · Deferred" : ""}`)
			.children(
				deferred &&
					h.span
						.class(
							badge,
							"border-amber-600/25 bg-amber-500/10 text-amber-800 dark:border-amber-400/25 dark:text-amber-300"
						)
						.children(Icon(h, Clock, "size-3"), h.span("Deferred")),
				h.span
					.class("min-w-0 truncate")
					.children("Show from ", h.time.attr("datetime", date).children(date))
			)
	);
};

const RowDate = <M>(h: Html.H<M>, todo: TodoItem, today: string) => {
	const category = dueCategory(todo.metadata.due, today);
	const date = todo.completed ? todo.completion_date : validDueDate(todo.metadata.due);
	if (date === null)
		return !todo.completed && category === "invalid" && Warning(h, "Invalid due date");
	const label = todo.completed
		? "Completed"
		: category === "today"
			? "Today ·"
			: category === "overdue"
				? "Overdue ·"
				: "Due";
	return h.span
		.class(
			"flex shrink-0 items-center gap-1 truncate rounded px-1.5 py-0.5 text-xs tabular-nums",
			!todo.completed && category === "overdue"
				? "bg-destructive/10 text-destructive"
				: !todo.completed && category === "today"
					? "bg-accent text-accent-foreground"
					: "text-muted-foreground"
		)
		.attr("title", `${label} ${date}`)
		.children(
			Icon(h, todo.completed ? Check : CalendarDays, "size-3"),
			h.span.class("sr-only").children(todo.completed ? "Completed " : "Due "),
			h.time.class("sr-only @min-[20rem]:not-sr-only").attr("datetime", date).children(date)
		);
};

// A native checkbox drawn as the status circle. A click or the first Space
// keydown sends one toggle for the item shown at that moment. The browser
// would act on Space at keyup, after a refresh may have given this element or
// the focus to another item, so keyup's default is always cancelled; repeats
// and composition send nothing. `checked` is controlled and the click default
// is cancelled too: the box shows only what the confirmed file says. While
// writes are blocked it stays focusable, since disabling it would drop focus.
const Completion = <M>(h: Html.H<M>, todo: TodoItem, toggle: M | null) =>
	h.label
		.class(
			"relative -m-1 flex size-6 shrink-0 items-center justify-center transition-opacity has-aria-disabled:opacity-60 has-aria-disabled:delay-150"
		)
		.children(
			h.input
				.class(
					"size-4 shrink-0 cursor-pointer appearance-none rounded-full border border-input shadow-xs outline-none checked:border-(--completed) checked:bg-(--completed) focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-disabled:cursor-not-allowed dark:bg-input/30 dark:checked:bg-(--completed)"
				)
				.attrs({
					type: "checkbox",
					"aria-label": todo.description,
					"aria-disabled": `${toggle === null}`,
				})
				.checked(todo.completed)
				.on("click", () => toggle ?? undefined, { preventDefault: "always" })
				.on(
					"keydown",
					({ key, repeat, composing, ctrl, alt, meta }) =>
						key === " " && !repeat && !composing && !ctrl && !alt && !meta
							? (toggle ?? undefined)
							: undefined,
					{ preventDefault: true }
				)
				.on("keyup", () => undefined, { preventDefault: "always" }),
			todo.completed &&
				Icon(h, Check, "pointer-events-none absolute size-3 text-primary-foreground")
		);

/**
 * One dense List row. `toggle` requests the other completion state, or is
 * `null` while writes are blocked.
 */
export const TodoRow = <M>(h: Html.H<M>, todo: TodoItem, today: string, toggle: M | null) => {
	const recurrence = recurrenceLabel(todo.metadata.rec);
	return h.div
		.class(
			"@container flex h-10 min-w-0 flex-1 items-center gap-2 px-3",
			todo.completed && "text-muted-foreground"
		)
		.children(
			Completion(h, todo, toggle),
			h.span
				.class(
					"w-6 shrink-0 text-center font-mono text-xs",
					todo.priority
						? (priorityClass[todo.priority] ?? "bg-muted text-muted-foreground")
						: "text-muted-foreground"
				)
				.children(todo.priority ? `(${todo.priority})` : "—"),
			h.p
				.class("min-w-16 flex-1 truncate text-sm", todo.completed && "line-through")
				.children(
					todo.completed && h.span.class("sr-only").children("Completed: "),
					todo.description
				),
			Tags(h, todo),
			recurrence !== null &&
				h.span
					.class(badge, "border-border text-muted-foreground")
					.attr("title", `Recurrence: ${recurrence}`)
					.children(
						Icon(h, Repeat, "size-3"),
						h.span.class("sr-only @min-[20rem]:not-sr-only").children("Recurring")
					),
			todo.metadata.t !== undefined && ShowFrom(h, todo, today),
			RowDate(h, todo, today)
		);
};
