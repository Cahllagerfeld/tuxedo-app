import { HtmlKeyboard, type Html } from "effect/ui/html";
import { CalendarDays, Check, Clock, Repeat, TriangleAlert } from "lucide";

import type { TodoItem } from "@tuxedo/contracts/todo";

import { Icon } from "../shell/icon";
import {
	dueCategory,
	validDueDate,
	recurrenceLabel,
	isDeferred,
	showFromDate,
} from "../todoMetadata";
import { RowCommand, RowMenu } from "./RowMenu";

const priorityClass: Record<string, string> = {
	A: "bg-(--priority-a-muted) text-(--priority-a)",
	B: "bg-(--priority-b-muted) text-(--priority-b)",
	C: "bg-(--priority-c-muted) text-(--priority-c)",
};

const badge =
	"inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-4xl border px-2 py-0.5 text-xs font-medium whitespace-nowrap";
const overflowBadge =
	"inline-flex h-4 shrink-0 items-center rounded-4xl border border-current/20 bg-current/5 px-1.5 text-xs font-normal text-inherit tabular-nums";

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

const ignore = () => undefined;

export type RowCommands<M> = {
	readonly toggle: M | null;
	readonly edit: M | null;
	readonly remove: M | null;
	readonly due: M | null;
	readonly defer: M | null;
	readonly moveUp: M | null;
	readonly moveDown: M | null;
};

const rowShortcuts = <M>(commands: RowCommands<M>) =>
	HtmlKeyboard.shortcuts(
		[
			commands.toggle && { key: " ", message: commands.toggle },
			commands.edit && { key: "Enter", message: commands.edit },
			commands.edit && { key: "e", message: commands.edit },
			commands.edit && { key: "E", message: commands.edit },
			commands.due && { key: "d", message: commands.due },
			commands.due && { key: "D", message: commands.due },
			commands.defer && { key: "s", message: commands.defer },
			commands.defer && { key: "S", message: commands.defer },
			commands.remove && { key: "Delete", message: commands.remove },
			commands.remove && { key: "Backspace", message: commands.remove },
			commands.moveUp && { key: "ArrowUp", alt: true, message: commands.moveUp },
			commands.moveDown && { key: "ArrowDown", alt: true, message: commands.moveDown },
		].filter((row) => row !== null)
	);

// Space's keyup could activate another row after a refresh moves focus, so keydown toggles.
const Completion = <M>(h: Html.H<M>, todo: TodoItem, commands: RowCommands<M>) =>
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
					"aria-disabled": `${commands.toggle === null}`,
					"aria-keyshortcuts": "Space Enter E D S Delete Alt+ArrowUp Alt+ArrowDown",
				})
				.checked(todo.completed)
				.on("click", () => commands.toggle ?? undefined, { preventDefault: "always" })
				.on("keydown", rowShortcuts(commands), { preventDefault: true })
				.on("keyup", ignore, { preventDefault: "always" }),
			todo.completed &&
				Icon(h, Check, "pointer-events-none absolute size-3 text-primary-foreground")
		);

const Selection = <M>(h: Html.H<M>, todo: TodoItem, selected: boolean, toggle: M) =>
	h.label.class("relative -m-1 flex size-6 shrink-0 items-center justify-center").children(
		h.input
			.class(
				"size-4 shrink-0 cursor-pointer appearance-none rounded-[4px] border border-input shadow-xs outline-none checked:border-primary checked:bg-primary focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30 dark:checked:bg-primary"
			)
			.attrs({ type: "checkbox", "aria-label": `Select ${todo.description}` })
			.checked(selected)
			.on("click", toggle, { preventDefault: "always" }),
		selected && Icon(h, Check, "pointer-events-none absolute size-3 text-primary-foreground")
	);

export type RowActions<M> = RowCommands<M> & {
	readonly details: M;
	readonly detailsOpen: boolean;
	readonly selection: { readonly selected: boolean; readonly toggle: M } | null;
};

const RowActionsMenu = <M>(
	h: Html.H<M>,
	key: string,
	label: string,
	actions: RowActions<M>,
	row: Html.Element<M, never, Html.EventsOf<"div">, HTMLDivElement, "div">
) => {
	const menu: Record<RowCommand, M | null> = {
		details: actions.details,
		edit: actions.edit,
		due: actions.due,
		defer: actions.defer,
		up: actions.moveUp,
		down: actions.moveDown,
		delete: actions.remove,
	};
	return RowMenu(h, {
		key,
		props: {
			label,
			enabled: RowCommand.literals.filter((command) => menu[command] !== null),
		},
		onEmit: { Chose: ({ command }) => menu[command] ?? undefined },
		slots: { row },
	});
};

// A click on the row past its checkbox opens its details, or selects it while selecting.
export const TodoRow = <M>(
	h: Html.H<M>,
	key: string,
	todo: TodoItem,
	today: string,
	actions: RowActions<M>
) => {
	const recurrence = recurrenceLabel(todo.metadata.rec);
	const row = h.div
		.class(
			"@container flex h-10 min-w-0 flex-1 items-center gap-2 pl-3",
			todo.completed && "text-muted-foreground"
		)
		.children(
			actions.selection === null
				? Completion(h, todo, actions)
				: Selection(h, todo, actions.selection.selected, actions.selection.toggle),
			h.div
				.class("flex h-full min-w-0 flex-1 items-center gap-2 pr-3")
				.on("click", actions.selection?.toggle ?? actions.details)
				.children(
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
						.on("dblclick", () => actions.edit ?? undefined)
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
				)
		);
	return actions.selection === null ? RowActionsMenu(h, key, todo.description, actions, row) : row;
};
