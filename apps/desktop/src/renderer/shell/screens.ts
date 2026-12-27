import type { Html } from "effect/ui/html";
import { FolderOpen, LoaderCircle, TriangleAlert } from "lucide";

import type { Catalogue } from "@tuxedo/contracts";

import { QuickAdd } from "../editor/Editor";
import type { EditorOptions } from "../editor/state";
import type { StartLocation } from "../session";
import { Icon } from "./icon";
import { Scrollable } from "./scroll";
import { WorkspaceOptions, type WorkspaceMessages } from "./switcher";
import {
	Activity,
	byCreation,
	outlineButton,
	primaryButton,
	WorkspaceDot,
	type Workspace,
} from "./ui";
import type { WorkspaceState } from "./workspace";

const emptyRoot =
	"flex min-h-full w-full min-w-0 flex-1 flex-col items-center justify-center gap-4 p-12 text-center text-balance";
const emptyMedia =
	"flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground";

export const Loading = <M>(h: Html.H<M>) =>
	h.section
		.class(emptyRoot)
		.attr("aria-label", "Loading workspace session")
		.children(
			h.div.class(emptyMedia).children(Icon(h, LoaderCircle, "size-6 animate-spin")),
			h.div
				.class("flex max-w-sm flex-col items-center gap-2")
				.children(
					h.h1.class("text-lg font-medium tracking-tight").children("Loading workspaces…"),
					h.p
						.class("text-sm/relaxed text-muted-foreground")
						.children("Restoring your Workspace session.")
				)
		);

export const Unavailable = <M>(
	h: Html.H<M>,
	options: {
		readonly title: string;
		readonly message: string;
		readonly retry?: M;
		readonly reading?: boolean;
	}
) =>
	h.section
		.class(emptyRoot)
		.attr("aria-label", options.title)
		.children(
			h.div
				.class(
					"grid w-full max-w-md grid-cols-[auto_1fr] gap-x-2.5 gap-y-0.5 rounded-lg border border-destructive/30 bg-card px-4 py-3 text-left text-sm text-destructive"
				)
				.attr("role", "alert")
				.children(
					h.span.class("row-span-2 translate-y-0.5").children(Icon(h, TriangleAlert)),
					h.h1.class("font-medium").children(options.title),
					h.p.class("text-sm text-destructive/90").children(options.message)
				),
			options.retry !== undefined &&
				h.button
					.class(outlineButton)
					.attr("type", "button")
					.disabled(options.reading ?? false)
					.on("click", options.retry)
					.children("Retry")
		);

type ScreenOptions<M> = {
	readonly catalogue: Catalogue;
	readonly state: WorkspaceState;
	readonly canManage: boolean;
	readonly activity: string | null;
	readonly messages: WorkspaceMessages<M>;
};

const sidebar =
	"flex w-(--sidebar-width) shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground";
const link =
	"rounded-sm underline decoration-muted-foreground/40 underline-offset-4 outline-none hover:decoration-current focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50";

const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path;
const shortPath = (path: string) => path.replace(/^\/(?:Users|home)\/[^/]+(?=\/)/, "~");

const FilePath = <M>(h: Html.H<M>, path: string) =>
	h.span
		.class("font-mono text-xs break-all text-foreground")
		.attr("title", path)
		.children(shortPath(path));

/** The List before any Workspace exists: the first Todo item creates its Todo file. */
export const Start = <M>(
	h: Html.H<M>,
	options: Omit<ScreenOptions<M>, "catalogue" | "state"> & {
		readonly location: StartLocation | null;
		readonly today: string;
		readonly editor: EditorOptions<M>;
	}
) => {
	const { location, messages, editor, today, activity } = options;
	const file = location?.file ?? null;
	const existing = location?.existing ?? null;
	const action = (label: string, message: M) =>
		h.button
			.class(link, "text-foreground")
			.attr("type", "button")
			.disabled(!options.canManage)
			.on("click", message)
			.children(label);
	return h.div.class("flex min-h-0 min-w-0 flex-1").children(
		h.aside
			.class(sidebar, "max-md:hidden")
			.attr("aria-label", "Workspace")
			.children(
				h.div
					.class("flex h-(--list-header-height) shrink-0 items-center gap-2.5 border-b px-4")
					.children(
						h.span
							.class("size-2.5 shrink-0 rounded-full border border-dashed border-muted-foreground")
							.attr("aria-hidden", "true"),
						h.span
							.class("flex min-w-0 flex-col")
							.children(
								h.span
									.class("truncate text-sm font-semibold")
									.children(file === null ? "New list" : fileName(file.todoPath)),
								h.span.class("text-xs text-muted-foreground").children("Not saved yet")
							)
					)
			),
		h.main
			.class("flex min-h-0 min-w-0 flex-1 flex-col")
			.attr("aria-label", "New list")
			.children(
				h.div
					.class("flex h-(--list-header-height) shrink-0 flex-col justify-center border-b px-4")
					.children(
						h.h1.class("text-sm font-semibold").children("Todo items"),
						h.p.class("text-xs text-muted-foreground").children("Nothing here yet")
					),
				!editor.draft?.detached && QuickAdd(h, editor),
				h.p
					.class("flex-1 py-4 pr-4 pl-9 text-sm text-muted-foreground")
					.children(
						"Type your first Todo item and press Enter. For example, ",
						h.span
							.class("font-mono text-xs text-foreground")
							.children(`Call Sam @phone due:${today}`)
					),
				h.footer
					.class(
						"flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t px-4 py-2.5 text-xs text-muted-foreground"
					)
					.children(
						activity !== null
							? Activity(h, activity)
							: h.p.children(
									file !== null && ["Will save to ", FilePath(h, file.todoPath), " · "],
									action(
										file === null ? "Choose where to save…" : "Change…",
										messages.chooseLocation
									)
								),
						existing === null
							? h.p.children(
									"Already have one? ",
									action("Open a Todo file…", messages.openFile(null))
								)
							: h.p.children(
									"You already have ",
									FilePath(h, existing),
									" · ",
									action("Open it", messages.openFile(existing)),
									" · ",
									action("Open another…", messages.openFile(null))
								)
					)
			)
	);
};

const RecoveryRow = <M>(h: Html.H<M>, workspace: Workspace, options: ScreenOptions<M>) => {
	const current = workspace.id === options.catalogue.active_workspace_id;
	return h.li
		.key(workspace.id)
		.class("flex min-w-0 items-center gap-0.5")
		.children(
			h.button
				.class(
					"flex h-8 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 text-left text-sm outline-none hover:bg-sidebar-accent focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50",
					current && "bg-sidebar-accent font-medium"
				)
				.attrs({
					type: "button",
					title: workspace.todo_path,
					"aria-current": current ? "true" : "false",
				})
				.disabled(!options.canManage)
				.on("click", options.messages.switchWorkspace(workspace.id))
				.children(
					WorkspaceDot(h, workspace, "size-2"),
					h.span.class("min-w-0 truncate").children(workspace.name)
				),
			WorkspaceOptions(h, workspace, {
				state: options.state,
				disabled: !options.canManage,
				messages: options.messages,
			})
		);
};

/** Saved Workspaces exist, but none has a loaded Todo file. */
export const Recovery = <M>(
	h: Html.H<M>,
	options: ScreenOptions<M> & { readonly warning: string | null }
) => {
	const { catalogue, warning, messages, activity } = options;
	const active = catalogue.workspaces.find(({ id }) => id === catalogue.active_workspace_id);
	const button = (style: string, label: string, message: M) =>
		h.button
			.class(style)
			.attr("type", "button")
			.disabled(!options.canManage)
			.on("click", message)
			.children(label);
	return h.div.class("flex min-h-0 min-w-0 flex-1 max-md:flex-col").children(
		h.nav
			.class(sidebar, "min-h-0 max-md:max-h-1/2 max-md:w-full max-md:border-r-0 max-md:border-b")
			.attr("aria-label", "Workspaces")
			.children(
				Scrollable(h, { content: "p-2", tabStop: false }, [
					h.ul
						.class("space-y-0.5")
						.children(
							byCreation(catalogue.workspaces).map((workspace) =>
								RecoveryRow(h, workspace, options)
							)
						),
					h.button
						.class(
							"mt-1 flex h-8 w-full items-center gap-2 rounded-md px-1.5 text-left text-sm text-muted-foreground outline-none hover:bg-sidebar-accent focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
						)
						.attr("type", "button")
						.disabled(!options.canManage)
						.on("click", messages.openFile(null))
						.children(Icon(h, FolderOpen, "size-3.5"), "Open Todo file…"),
				])
			),
		h.main.class("min-h-0 min-w-0 flex-1 overflow-y-auto px-6 py-10 sm:px-10").children(
			active !== undefined && warning !== null
				? [
						h.div
							.key("warning")
							.attr("role", "alert")
							.children(
								h.h1
									.class("text-xl font-semibold tracking-tight")
									.children(`Can’t open ${active.name}`),
								h.p.class("mt-2 max-w-prose text-sm text-muted-foreground").children(warning),
								h.p.class("mt-1 text-sm").children(FilePath(h, active.todo_path))
							),
						h.div
							.key("actions")
							.class("mt-6 flex flex-wrap gap-2")
							.children(
								button(primaryButton, "Locate file…", messages.locateFile(active.id)),
								button(outlineButton, "Try again", messages.refresh)
							),
					]
				: [
						h.h1
							.key("title")
							.class("text-xl font-semibold tracking-tight")
							.children("No Workspace open"),
						h.p
							.key("hint")
							.class("mt-2 text-sm text-muted-foreground")
							.children("Choose a saved Workspace, or start another Todo file."),
						h.div
							.key("actions")
							.class("mt-6 flex flex-wrap gap-2")
							.children(button(outlineButton, "New Todo file…", messages.createFile)),
					],
			h.div.class("mt-4 min-h-5 text-xs text-muted-foreground").children(Activity(h, activity))
		)
	);
};
