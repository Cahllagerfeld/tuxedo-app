import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { ContextMenu } from "effect/ui/kit";
import { ArrowDown, ArrowUp, PanelRight, Pencil, Trash, type IconNode } from "lucide";
import { Icon } from "../shell/icon";
import { menuItem, menuPopup, menuPositioner } from "../shell/ui";

export const RowCommand = Schema.Literals(["details", "edit", "up", "down", "delete"]);
export type RowCommand = typeof RowCommand.Type;

const entries: ReadonlyArray<{
	readonly value: RowCommand;
	readonly label: string;
	readonly icon: IconNode;
	readonly keys: string;
}> = [
	{ value: "details", label: "Show details", icon: PanelRight, keys: "" },
	{ value: "edit", label: "Edit line", icon: Pencil, keys: "↵" },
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

// A right click, the Menu key or Shift+F10 anywhere on the row opens its actions.
// The row stays out of the tab order: its checkbox remains the row's focus stop.
export const RowMenu = Html.component({
	name: "RowMenu",
	props: Schema.Struct({ enabled: Schema.Array(RowCommand) }),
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
		ContextMenu(h, {
			props: {
				open: model.open,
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
				Settled: () => undefined,
			},
			view: (menu) =>
				h.div.class("contents").children(
					menu
						.trigger(h.div.class("flex min-w-0 flex-1 outline-none"))
						.attr("tabindex", "-1")
						.children(h.slots.row),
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
