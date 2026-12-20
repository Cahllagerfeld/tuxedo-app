import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Menu } from "effect/ui/kit";
import { ArrowDown, ArrowUp, Ellipsis, Pencil, Trash, type IconNode } from "lucide";
import { Icon } from "../shell/icon";
import { menuItem, menuPopup, menuPositioner } from "../shell/ui";
import { iconButton } from "./styles";

export const RowCommand = Schema.Literals(["edit", "up", "down", "delete"]);
export type RowCommand = typeof RowCommand.Type;

const entries: ReadonlyArray<{
	readonly value: RowCommand;
	readonly label: string;
	readonly icon: IconNode;
	readonly keys: string;
}> = [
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

export const RowMenu = Html.component({
	name: "RowMenu",
	props: Schema.Struct({ label: Schema.String, enabled: Schema.Array(RowCommand) }),
	model: Schema.Struct({ open: Schema.Boolean }),
	message: RowMenuMessage,
	events: RowMenuEvents,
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
						.trigger({ element: h.button })
						.class(
							iconButton,
							"size-7 text-muted-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-popup-open:bg-muted data-popup-open:opacity-100"
						)
						.attrs({ "aria-label": `More actions for ${h.props.label}`, title: "More actions" })
						.children(Icon(h, Ellipsis, "size-3.5")),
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
										h.kbd.class("font-sans text-xs text-muted-foreground").children(keys)
									)
							)
						)
					)
				),
		}),
});
