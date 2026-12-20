import type { ConfirmedSession } from "@tuxedo/contracts";
import type { TodoItem } from "@tuxedo/contracts/todo";
import type { Html } from "effect/ui/html";
import { PanelLeft, Undo2, X } from "lucide";
import { projectReader, type ReaderProjection } from "../reader/projection";
import { TodoList } from "../reader/TodoList";
import { Icon } from "./icon";
import { Home, Loading, Unavailable } from "./screens";
import { Sidebar } from "./Sidebar";
import { StatusBar } from "./StatusBar";

export type ShellMessages<M> = {
	readonly retry: M;
	readonly toggleSidebar: M;
	readonly toggleSidebarSheet: M;
	readonly dismissSidebarSheet: M;
	readonly undo: M;
	readonly dismissNotice: M;
	readonly toggleCompletion: (item: TodoItem) => M;
};

/** The write in flight, if any. The List keeps showing the last confirmed contents meanwhile. */
export type Pending = "completion" | "undo" | null;

export type ShellOptions<M> = {
	readonly shown: ConfirmedSession | null;
	readonly reading: boolean;
	readonly readFailure: string | null;
	readonly today: string;
	readonly sidebarOpen: boolean;
	readonly sidebarSheetOpen: boolean;
	/** Whether a write may start now: false while one is pending or the session needs recovery. */
	readonly canWrite: boolean;
	readonly pending: Pending;
	readonly notice: string | null;
	readonly messages: ShellMessages<NoInfer<M>>;
};

const ghostIconButton =
	"size-8 shrink-0 items-center justify-center rounded-[min(var(--radius-md),10px)] text-sm outline-none transition-all select-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:bg-muted/50 [app-region:no-drag]";
const ghostButton =
	"inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-[min(var(--radius-md),10px)] px-2.5 text-sm outline-none transition-all select-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-inherit dark:hover:bg-muted/50 [app-region:no-drag]";
const outlineButton =
	"inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-sm font-medium whitespace-nowrap shadow-xs outline-none transition-all hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 dark:border-input dark:bg-input/30 dark:hover:bg-input/50";

// Disabled through `aria-disabled` so a focused button keeps the focus while
// its Undo runs; a click then sends nothing.
const Undo = <M>(h: Html.H<M>, options: ShellOptions<M>) => {
	const label = options.shown?.undoLabel;
	const enabled = label !== undefined && options.canWrite;
	return h.button
		.key("undo")
		.class(ghostButton)
		.attrs({
			type: "button",
			"aria-disabled": `${!enabled}`,
			title: label ?? "Nothing to undo",
		})
		.on("click", () => (enabled ? options.messages.undo : undefined))
		.children(Icon(h, Undo2), h.span.children(label ?? "Undo"));
};

// The traffic lights sit over the left of this header, hence its fixed inset.
const Header = <M>(h: Html.H<M>, options: ShellOptions<M>, ready: boolean) =>
	h.header
		.class(
			"flex h-(--window-toolbar-height) shrink-0 items-center bg-window-background pl-24 text-sm font-medium text-muted-foreground select-none [app-region:drag]"
		)
		.children(
			ready
				? [
						h.button
							.key("sidebar")
							.class(ghostIconButton, "hidden md:inline-flex")
							.attrs({
								type: "button",
								"aria-label": "Toggle Sidebar",
								"aria-controls": "workspace-sidebar",
								"aria-expanded": `${options.sidebarOpen}`,
							})
							.on("click", options.messages.toggleSidebar)
							.children(Icon(h, PanelLeft)),
						h.button
							.key("sidebar-sheet")
							.class(ghostIconButton, "inline-flex md:hidden")
							.attrs({
								type: "button",
								"aria-label": "Toggle Sidebar",
								"aria-controls": "workspace-sidebar-sheet",
								"aria-expanded": `${options.sidebarSheetOpen}`,
							})
							.on("click", options.messages.toggleSidebarSheet)
							.children(Icon(h, PanelLeft)),
						Undo(h, options),
					]
				: h.span.class("pl-2 text-xs font-semibold tracking-wide").children("Tuxedo")
		);

// A failed refresh keeps the last confirmed contents on screen and says so.
const RefreshFailure = <M>(h: Html.H<M>, reason: string, reading: boolean, retry: M) =>
	h.div
		.class("flex shrink-0 flex-wrap items-center gap-3 border-b p-3 text-sm")
		.attr("role", "alert")
		.children(
			h.span
				.class("min-w-0 flex-1")
				.children(
					`Could not refresh the Workspace session: ${reason} Showing the last confirmed contents.`
				),
			h.button
				.class(outlineButton)
				.attr("type", "button")
				.disabled(reading)
				.on("click", retry)
				.children("Retry")
		);

const Toolbar = <M>(h: Html.H<M>, reader: ReaderProjection) => {
	const count = reader.visible.length;
	return h.div
		.class("flex h-16 shrink-0 flex-wrap items-center justify-between gap-2 border-b px-5 py-3")
		.children(
			h.div.children(
				h.p.class("text-sm font-medium").children("Todo items"),
				h.p
					.class("text-xs text-muted-foreground")
					.children(
						`${count} ${count === 1 ? "item" : "items"}`,
						reader.hiddenDeferred > 0 && ` · ${reader.hiddenDeferred} deferred hidden`
					)
			)
		);
};

const Reader = <M>(h: Html.H<M>, options: ShellOptions<M>, reader: ReaderProjection) =>
	h.div.class("relative flex min-h-0 min-w-0 flex-1 overflow-hidden").children(
		options.sidebarOpen &&
			h.div
				.key("sidebar")
				.class("hidden min-h-0 shrink-0 md:flex")
				.children(Sidebar(h, reader, "workspace-sidebar")),
		options.sidebarSheetOpen && [
			h.div
				.key("sidebar-backdrop")
				.class(
					"fixed inset-x-0 top-(--window-toolbar-height) bottom-0 z-40 bg-black/10 supports-backdrop-filter:backdrop-blur-xs md:hidden"
				)
				.attr("aria-hidden", "true")
				.on("click", options.messages.dismissSidebarSheet),
			h.div
				.key("sidebar-sheet")
				.class("fixed top-(--window-toolbar-height) bottom-0 left-0 z-50 flex shadow-lg md:hidden")
				.children(Sidebar(h, reader, "workspace-sidebar-sheet")),
		],
		h.main
			.key("content")
			.class(
				"flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
				// The narrow sheet covers the List; keep keyboard focus out of it too.
				options.sidebarSheetOpen && "max-md:[interactivity:inert]"
			)
			.children(
				options.readFailure !== null &&
					RefreshFailure(h, options.readFailure, options.reading, options.messages.retry),
				Toolbar(h, reader),
				TodoList(
					h,
					reader,
					options.today,
					options.canWrite ? options.messages.toggleCompletion : null
				),
				StatusBar(h, reader, options.reading, options.pending)
			)
	);

const Content = <M>(h: Html.H<M>, options: ShellOptions<M>) => {
	const { shown } = options;
	if (shown === null)
		return options.readFailure === null
			? Loading(h)
			: Unavailable(h, {
					title: "Could not load your Workspaces",
					message: options.readFailure,
					retry: options.messages.retry,
					reading: options.reading,
				});
	const session = shown.session;
	switch (session.status) {
		case "unavailable":
			return Unavailable(h, { title: "Workspaces unavailable", message: session.error });
		case "empty":
			return Home(h, session.catalogue, session.warning);
		case "ready":
			return Reader(h, options, projectReader(session, options.today));
	}
};

// Floats over the bottom of the surface, so showing or dismissing it never
// moves the List. The live region stays mounted so each new text is announced.
const Notice = <M>(h: Html.H<M>, notice: string | null, ready: boolean, dismiss: M) =>
	h.div
		.key("notice")
		.class(
			"pointer-events-none absolute inset-x-0 z-30 flex justify-center px-4",
			ready ? "bottom-10" : "bottom-4"
		)
		.attr("role", "status")
		.children(
			notice !== null &&
				h.div
					.class(
						"pointer-events-auto flex max-w-lg min-w-0 items-start gap-2 rounded-lg border border-border bg-card py-2 pr-1.5 pl-3 text-sm text-card-foreground shadow-md"
					)
					.children(
						h.p.class("min-w-0 flex-1 py-1 break-words").children(notice),
						h.button
							.class(ghostIconButton, "inline-flex size-7")
							.attrs({ type: "button", "aria-label": "Dismiss" })
							.on("click", dismiss)
							.children(Icon(h, X))
					)
		);

/** The window: draggable header and the inset rounded surface holding the current screen. */
export const Shell = <M>(h: Html.H<M>, options: ShellOptions<M>) => {
	const ready = options.shown?.session.status === "ready";
	return h.div
		.class(
			"flex h-dvh min-h-0 flex-col overflow-hidden bg-window-background font-normal antialiased"
		)
		.children(
			Header(h, options, ready),
			h.div
				.class(
					"relative m-1 flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border border-border bg-background shadow-sm"
				)
				.attr("data-slot", "app-inset")
				.children(
					options.shown !== null && !ready && options.readFailure !== null
						? h.div
								.class("flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden")
								.children(
									RefreshFailure(h, options.readFailure, options.reading, options.messages.retry),
									Content(h, options)
								)
						: Content(h, options),
					Notice(h, options.notice, ready, options.messages.dismissNotice)
				)
		);
};
