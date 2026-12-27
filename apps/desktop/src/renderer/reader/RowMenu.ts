import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html, HtmlKeyboard } from "effect/ui/html";
import { Menu } from "effect/ui/kit";
import {
	ArrowDown,
	ArrowUp,
	CalendarClock,
	CalendarDays,
	Ellipsis,
	PanelRight,
	Pencil,
	Trash,
	type IconNode,
} from "lucide";

import { Icon } from "../shell/icon";
import { menuItem, menuPopup, menuPositioner } from "../shell/ui";
import { iconButton } from "./styles";

export const RowCommand = Schema.Literals([
	"toggle",
	"details",
	"edit",
	"due",
	"defer",
	"up",
	"down",
	"delete",
]);
export type RowCommand = typeof RowCommand.Type;

// The keys a focused row answers, from its checkbox or, after a click, the row itself.
export const rowKeys: ReadonlyArray<{
	readonly key: string;
	readonly alt?: true;
	readonly command: RowCommand;
}> = [
	{ key: " ", command: "toggle" },
	{ key: "Enter", command: "edit" },
	{ key: "e", command: "edit" },
	{ key: "E", command: "edit" },
	{ key: "d", command: "due" },
	{ key: "D", command: "due" },
	{ key: "s", command: "defer" },
	{ key: "S", command: "defer" },
	{ key: "Delete", command: "delete" },
	{ key: "Backspace", command: "delete" },
	{ key: "ArrowUp", alt: true, command: "up" },
	{ key: "ArrowDown", alt: true, command: "down" },
];

const entries: ReadonlyArray<{
	readonly value: RowCommand;
	readonly label: string;
	readonly icon: IconNode;
	readonly keys: string;
}> = [
	{ value: "details", label: "Show details", icon: PanelRight, keys: "" },
	{ value: "edit", label: "Edit line", icon: Pencil, keys: "↵" },
	{ value: "due", label: "Set due date…", icon: CalendarDays, keys: "D" },
	{ value: "defer", label: "Defer until…", icon: CalendarClock, keys: "S" },
	{ value: "up", label: "Move up", icon: ArrowUp, keys: "⌥↑" },
	{ value: "down", label: "Move down", icon: ArrowDown, keys: "⌥↓" },
	{ value: "delete", label: "Delete…", icon: Trash, keys: "⌫" },
];

const RowMenuMessage = UiSchema.TaggedEnum({
	RequestedOpen: {},
	RequestedClose: {},
	Picked: { value: Schema.String },
});
const RowMenuEvents = UiSchema.TaggedEnum({ Chose: { command: RowCommand } });

// The row's trailing button, a right click, the Menu key or Shift+F10 anywhere on the row opens its actions.
// The row itself stays out of the tab order: its checkbox remains the row's focus stop.
export const RowMenu = Html.component({
	name: "RowMenu",
	props: Schema.Struct({ label: Schema.String, enabled: Schema.Array(RowCommand) }),
	model: Schema.Struct({ open: Schema.Boolean }),
	message: RowMenuMessage,
	events: RowMenuEvents,
	slots: ["row"],
	restore: false,
}).make({
	init: () => ({ open: false }),
	update: {
		RequestedOpen: ($) => $.evolve({ open: true }),
		RequestedClose: ($) => $.evolve({ open: false }),
		Picked: ($, { value }) => {
			const closed = $.evolve({ open: false });
			const command = RowCommand.literals.find((candidate) => candidate === value);
			return command !== undefined && $.props.enabled.includes(command)
				? closed.emit(RowMenuEvents.Chose({ command }))
				: closed;
		},
	},
	view: (h, model) =>
		Menu(h, {
			props: {
				open: model.open,
				align: "end",
				items: entries.map(({ value, label }) => ({
					value,
					label,
					disabled: !h.props.enabled.includes(value),
				})),
			},
			onEmit: {
				RequestedOpen: () => RowMenuMessage.RequestedOpen(),
				RequestedClose: () => RowMenuMessage.RequestedClose(),
				Picked: ({ value }) => RowMenuMessage.Picked({ value }),
				Highlighted: () => undefined,
				RequestedQuery: () => undefined,
				Settled: () => undefined,
			},
			view: (menu) =>
				h.div.class("contents").children(
					menu
						.contextTrigger(h.div.class("group/row flex min-w-0 flex-1 items-center outline-none"))
						.attr("tabindex", "-1")
						// The checkbox and the trigger handle their own keys, so this sees only the row's.
						.on(
							"keydown",
							HtmlKeyboard.shortcuts(
								rowKeys
									.filter(({ command }) => h.props.enabled.includes(command))
									.map(({ key, alt, command }) => ({
										key,
										alt,
										message: RowMenuMessage.Picked({ value: command }),
									}))
							),
							{ preventDefault: true }
						)
						.children(
							h.slots.row,
							menu
								.trigger({ element: h.button })
								.class(
									iconButton,
									"mr-2 size-7 text-muted-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-popup-open:bg-muted data-popup-open:opacity-100"
								)
								.attrs({ "aria-label": `More actions for ${h.props.label}`, title: "More actions" })
								.children(Icon(h, Ellipsis, "size-3.5"))
						),
					menu.positioner(h.div.class(menuPositioner)).children(
						menu.popup(h.div.class(menuPopup, "min-w-44")).children(
							entries.map(({ value, label, icon, keys }) =>
								menu
									.item({
										element: h.div.class(
											menuItem,
											value === "delete" && "text-destructive data-highlighted:text-destructive"
										),
										value,
									})
									.children(
										Icon(h, icon, "size-3.5"),
										h.span.class("flex-1").children(label),
										keys !== "" &&
											h.kbd.class("font-sans text-xs text-muted-foreground").children(keys)
									)
							)
						)
					)
				),
		}),
});
