import type { Html } from "effect/ui/html";
import { Menu, MenuTrigger, type MenuEvents } from "effect/ui/kit";
import { Check, ChevronsUpDown, Ellipsis, FilePlus, FolderOpen, Pencil, Trash2 } from "lucide";

import type { Catalogue, DesktopRequest } from "@tuxedo/contracts";

import { Icon } from "./icon";
import { Scrollable } from "./scroll";
import {
	byCreation,
	menuItem,
	menuPopup,
	menuPositioner,
	scrollingMenuPopup,
	scrollingMenuViewport,
	WorkspaceDot,
	type Workspace,
} from "./ui";
import { WorkspaceAction, type SwitcherPlace, type WorkspaceState } from "./workspace";

export type WorkspaceMessages<M> = {
	readonly workspace: (action: WorkspaceAction) => M;
	readonly switchWorkspace: (workspaceId: string) => M;
	readonly deleteWorkspace: (workspaceId: string) => M;
	readonly editWorkspace: (request: DesktopRequest<"editWorkspace">) => M;
	readonly openFile: (path: string | null) => M;
	readonly createFile: M;
	readonly chooseLocation: M;
	readonly locateFile: (workspaceId: string) => M;
	readonly refresh: M;
};

export type SwitcherOptions<M> = {
	readonly catalogue: Catalogue;
	readonly active: Workspace;
	readonly state: WorkspaceState;
	readonly disabled: boolean;
	readonly canNavigate: boolean;
	readonly messages: WorkspaceMessages<M>;
};

const SWITCHER = "workspace-switcher";
const triggerId = (place: SwitcherPlace) => `${SWITCHER}-${place}`;

export const SwitcherTrigger = <M>(
	h: Html.H<M>,
	{ state, canNavigate, messages }: SwitcherOptions<M>,
	place: SwitcherPlace,
	className: string
) =>
	MenuTrigger(h, {
		element: h.button.id(triggerId(place)).class(className).attr("type", "button"),
		props: { open: state.menu === place, popupId: SWITCHER, disabled: !canNavigate },
		onPress: messages.workspace(
			state.menu === place ? WorkspaceAction.ClosedMenu() : WorkspaceAction.OpenedMenu({ place })
		),
	});

export const SidebarSwitcherTrigger = <M>(
	h: Html.H<M>,
	options: SwitcherOptions<M>,
	fileName: string
) =>
	SwitcherTrigger(
		h,
		options,
		"sidebar",
		"flex h-12 w-full min-w-0 items-center gap-2.5 rounded-md px-2 text-left outline-none hover:bg-sidebar-accent focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 data-popup-open:bg-sidebar-accent"
	).children(
		WorkspaceDot(h, options.active),
		h.span
			.class("flex min-w-0 flex-1 flex-col")
			.children(
				h.span.class("sr-only").children("Switch Workspace, current: "),
				h.span.class("truncate text-sm font-semibold").children(options.active.name),
				h.span.class("truncate font-mono text-[11px] text-muted-foreground").children(fileName)
			),
		Icon(h, ChevronsUpDown, "size-4 text-muted-foreground")
	);

const editItem = { value: "edit", label: "Rename or recolor…" };
const editLabel = <M>(h: Html.H<M>) => [Icon(h, Pencil), editItem.label];
const removeItem = { value: "remove", label: "Remove workspace…" };
const removeClass = `${menuItem} text-destructive data-highlighted:text-destructive`;
const removeLabel = <M>(h: Html.H<M>) => [Icon(h, Trash2), removeItem.label];

type OptionsMenuOptions<M> = Pick<SwitcherOptions<M>, "state" | "disabled" | "messages">;

const optionsEvents =
	<M>(workspace: Workspace, { state, messages }: OptionsMenuOptions<M>) =>
	(event: MenuEvents) => {
		switch (event._tag) {
			case "RequestedOpen":
				return messages.workspace(WorkspaceAction.OpenedOptions({ workspaceId: workspace.id }));
			case "RequestedClose":
				return state.options === workspace.id
					? messages.workspace(WorkspaceAction.ClosedOptions())
					: undefined;
			case "Picked":
				return messages.workspace(
					event.value === editItem.value
						? WorkspaceAction.StartedEdit({
								workspaceId: workspace.id,
								name: workspace.name,
								color: workspace.color,
							})
						: WorkspaceAction.RequestedRemoval({ workspaceId: workspace.id })
				);
			default:
				return undefined;
		}
	};

const optionsProps = <M>(workspace: Workspace, { state, disabled }: OptionsMenuOptions<M>) => ({
	open: state.options === workspace.id,
	items: [editItem, removeItem],
	disabled,
});

export const WorkspaceOptions = <M>(
	h: Html.H<M>,
	workspace: Workspace,
	options: OptionsMenuOptions<M>
) =>
	Menu(h, {
		key: `options-${workspace.id}`,
		props: { ...optionsProps(workspace, options), side: "bottom", align: "end" },
		onEmit: optionsEvents(workspace, options),
		view: (menu) =>
			h.div.class("contents").children(
				menu
					.trigger({
						element: h.button
							.class(
								"inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 data-popup-open:bg-muted"
							)
							.attrs({ type: "button", "aria-label": `Options for ${workspace.name}` }),
					})
					.children(Icon(h, Ellipsis)),
				menu
					.positioner(h.div.class(menuPositioner))
					.children(
						menu
							.popup(h.div.class(menuPopup, "min-w-0"))
							.children(
								menu
									.item({ element: h.div.class(menuItem), value: editItem.value })
									.children(editLabel(h)),
								menu
									.item({ element: h.div.class(removeClass), value: removeItem.value })
									.children(removeLabel(h))
							)
					)
			),
	});

export const WorkspaceSwitcher = <M>(h: Html.H<M>, options: SwitcherOptions<M>) => {
	const { state, active, disabled, messages } = options;
	const workspaces = byCreation(options.catalogue.workspaces);
	const picked = (value: string) => {
		if (value === "create") return messages.createFile;
		if (value === "open") return messages.openFile(null);
		const id = value.startsWith("open:") ? value.slice("open:".length) : null;
		return id === null || id === active.id ? undefined : messages.switchWorkspace(id);
	};
	return Menu(h, {
		key: SWITCHER,
		props: {
			open: state.menu !== null,
			id: SWITCHER,
			triggerId: state.menu === null ? null : triggerId(state.menu),
			items: [
				...workspaces.flatMap((workspace) => [
					{ value: `open:${workspace.id}`, label: workspace.name, disabled },
					{ value: `options:${workspace.id}`, label: `Options for ${workspace.name}`, disabled },
				]),
				{ value: "create", label: "New Todo file…", disabled },
				{ value: "open", label: "Open Todo file…", disabled },
			],
			side: "bottom",
			align: "start",
		},
		onEmit: (event) => {
			switch (event._tag) {
				case "RequestedClose":
					return messages.workspace(WorkspaceAction.ClosedMenu());
				case "Picked":
					return picked(event.value);
				default:
					return undefined;
			}
		},
		view: (menu) =>
			menu.positioner(h.div.class(menuPositioner)).children(
				menu.popup(h.div.class(scrollingMenuPopup, "w-64 max-w-[calc(100vw-2rem)]")).children(
					Scrollable(
						h,
						{
							root: "flex min-w-0 flex-col",
							viewport: scrollingMenuViewport,
							content: "p-1",
							tabStop: false,
						},
						[
							h.div
								.class("px-2 py-1.5 text-xs font-medium text-muted-foreground")
								.attr("aria-hidden", "true")
								.children("Workspaces"),
							...workspaces.map((workspace) => {
								const current = workspace.id === active.id;
								return h.div
									.key(workspace.id)
									.class("flex min-w-0 items-center gap-0.5")
									.attr("role", "none")
									.children(
										menu
											.item({
												element: h.div.class(menuItem, "flex-1"),
												value: `open:${workspace.id}`,
											})
											.attr("aria-current", current ? "true" : "false")
											.children(
												WorkspaceDot(h, workspace, "size-2"),
												h.span.class("min-w-0 flex-1 truncate").children(workspace.name),
												current && [
													h.span.class("sr-only").children(", active"),
													Icon(h, Check, "size-4 text-muted-foreground"),
												]
											),
										Menu(h, {
											key: workspace.id,
											props: {
												...optionsProps(workspace, options),
												parentItem: `options:${workspace.id}`,
											},
											onEmit: optionsEvents(workspace, options),
											view: (submenu) =>
												h.div.class("contents").children(
													menu
														.item({
															element: submenu
																.submenuTrigger(
																	h.div.class(menuItem, "shrink-0 px-1.5 text-muted-foreground")
																)
																.attr("aria-label", `Options for ${workspace.name}`),
															value: `options:${workspace.id}`,
														})
														.children(Icon(h, Ellipsis)),
													submenu.positioner(h.div.class(menuPositioner)).children(
														submenu.popup(h.div.class(menuPopup, "min-w-0")).children(
															submenu
																.item({ element: h.div.class(menuItem), value: editItem.value })
																.children(editLabel(h)),
															submenu
																.item({
																	element: h.div.class(removeClass),
																	value: removeItem.value,
																})
																.children(removeLabel(h))
														)
													)
												),
										})
									);
							}),
							menu.separator(h.div.class("-mx-1 my-1 h-px bg-border")),
							menu
								.item({ element: h.div.class(menuItem), value: "create" })
								.children(Icon(h, FilePlus), "New Todo file…"),
							menu
								.item({ element: h.div.class(menuItem), value: "open" })
								.children(Icon(h, FolderOpen), "Open Todo file…"),
						]
					)
				)
			),
	});
};
