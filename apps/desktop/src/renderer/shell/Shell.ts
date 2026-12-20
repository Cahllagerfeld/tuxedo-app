import { Effect, Schema } from "effect";
import { Mount } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button, Dismissal } from "effect/ui/kit";
import { ChevronDown, House, PanelLeft, Undo2, X } from "lucide";

import type { ConfirmedSession } from "@tuxedo/contracts";
import type { TodoItem } from "@tuxedo/contracts/todo";

import { DetachedDraft } from "../editor/Editor";
import { projectReader } from "../reader/projection";
import { ReaderContent, type ReaderOptions } from "../reader/Reader";
import { CreationDialog, RemovalDialog } from "./dialogs";
import { DraftGuardDialog, type DraftGuardOptions } from "./DraftGuardDialog";
import { Icon } from "./icon";
import { Home, Loading, Unavailable } from "./screens";
import { Sidebar } from "./Sidebar";
import { StatusBar } from "./StatusBar";
import {
	SwitcherTrigger,
	WorkspaceSwitcher,
	type SwitcherOptions,
	type WorkspaceMessages,
} from "./switcher";
import { ghostButton, ghostIconButton, outlineButton, WorkspaceDot } from "./ui";
import type { WorkspaceState } from "./workspace";

export type ShellMessages<M> = WorkspaceMessages<M> & {
	readonly retry: M;
	readonly toggleSidebar: M;
	readonly toggleSidebarSheet: M;
	readonly dismissSidebarSheet: M;
	readonly undo: M;
	readonly dismissNotice: M;
	readonly toggleCompletion: (item: TodoItem) => M;
};

export type ShellOptions<M> = {
	readonly shown: ConfirmedSession | null;
	readonly reading: boolean;
	readonly readFailure: string | null;
	readonly today: string;
	readonly home: boolean;
	readonly sidebarOpen: boolean;
	readonly sidebarSheetOpen: boolean;
	readonly canWrite: boolean;
	readonly canManage: boolean;
	readonly activity: string | null;
	readonly notice: string | null;
	readonly workspace: WorkspaceState;
	readonly guard: DraftGuardOptions<NoInfer<M>> | null;
	readonly reader: ReaderOptions<NoInfer<M>>;
	readonly messages: ShellMessages<NoInfer<M>>;
};

type ReadySession = Extract<ConfirmedSession["session"], { status: "ready" }>;

const SHEET_TOGGLE = "sidebar-sheet-toggle";
const SIDEBAR = "workspace-sidebar";

// The sidebar stays mounted and slides: a column whose width collapses when wide, an overlay sheet when narrow.
// Closed, it is inert and hidden once the slide ends, so it leaves the tab order and the accessibility tree.
const sidebarFrameClass = (open: boolean, sheet: boolean) =>
	[
		"flex min-h-0 shrink-0 justify-end overflow-hidden ease-out",
		"max-md:fixed max-md:top-(--window-toolbar-height) max-md:bottom-0 max-md:left-0 max-md:z-50 max-md:transition-[translate,box-shadow,visibility] max-md:duration-200",
		sheet
			? "max-md:shadow-lg"
			: "max-md:invisible max-md:-translate-x-full max-md:[interactivity:inert]",
		"md:transition-[width,visibility] md:duration-200",
		open ? "md:w-(--sidebar-width)" : "md:invisible md:w-0 md:[interactivity:inert]",
	].join(" ");

// The closed sheet stays mounted but inert, so focus left inside it counts as lost.
const ReturnFocus = Mount.make(
	"ReturnFocus",
	{ args: { to: Schema.String, from: Schema.String } },
	(_node: Element, { to, from }) =>
		Effect.addFinalizer(() =>
			Effect.sync(() => {
				const focused = document.activeElement;
				if (
					focused === null ||
					focused === document.body ||
					!focused.isConnected ||
					focused.closest(`#${from}`) !== null
				)
					document.getElementById(to)?.focus();
			})
		).pipe(Effect.andThen(Effect.never))
);

const Undo = <M>(h: Html.H<M>, options: ShellOptions<M>) => {
	const label = options.shown?.undoLabel;
	return Button(h, {
		props: { disabled: label === undefined || !options.canWrite, focusableWhenDisabled: true },
		onPress: options.messages.undo,
	})
		.key("undo")
		.class(ghostButton)
		.attr("title", label ?? "Nothing to undo")
		.children(Icon(h, Undo2), h.span.children(label ?? "Undo"));
};

const sidebarToggle = <M>(h: Html.H<M>, open: boolean, controls: M, sheet: boolean) =>
	h.button
		.key(sheet ? "sidebar-sheet" : "sidebar")
		.class(ghostIconButton, sheet ? "md:hidden" : "max-md:hidden")
		.attrs({
			type: "button",
			"aria-label": "Toggle Sidebar",
			"aria-controls": SIDEBAR,
			"aria-expanded": open ? "true" : "false",
			...(sheet ? { id: SHEET_TOGGLE } : {}),
		})
		.on("click", controls)
		.children(Icon(h, PanelLeft));

// The header switcher stays laid out but invisible beside an open sidebar, so a shortcut can still anchor the menu.
const headerSwitcherClass = ({ sidebarOpen, sidebarSheetOpen }: ShellOptions<unknown>) =>
	sidebarSheetOpen
		? "invisible w-0 overflow-hidden px-0"
		: sidebarOpen
			? "md:invisible md:w-0 md:overflow-hidden md:px-0"
			: "";

const ReadyHeader = <M>(h: Html.H<M>, options: ShellOptions<M>, switcher: SwitcherOptions<M>) => [
	sidebarToggle(h, options.sidebarOpen, options.messages.toggleSidebar, false),
	sidebarToggle(h, options.sidebarSheetOpen, options.messages.toggleSidebarSheet, true),
	h.button
		.key("home")
		.class(ghostIconButton)
		.attrs({ type: "button", "aria-label": "Home", title: "All workspaces" })
		.disabled(!switcher.canNavigate)
		.on("click", options.messages.home)
		.children(Icon(h, House)),
	SwitcherTrigger(
		h,
		switcher,
		"header",
		`${ghostButton} max-w-48 min-w-0 data-popup-open:bg-muted ${headerSwitcherClass(options)}`
	)
		.key("switcher")
		.children(
			WorkspaceDot(h, switcher.active, "size-2"),
			h.span.class("sr-only").children("Switch Workspace, current: "),
			h.span.class("truncate").children(switcher.active.name),
			Icon(h, ChevronDown, "size-3.5 text-muted-foreground")
		),
	Undo(h, options),
];

const Header = <M>(h: Html.H<M>, options: ShellOptions<M>, switcher: SwitcherOptions<M> | null) =>
	h.header
		.class(
			"flex h-(--window-toolbar-height) shrink-0 items-center gap-0.5 bg-window-background pl-24 text-sm font-medium text-muted-foreground select-none [app-region:drag]"
		)
		.children(
			switcher !== null
				? ReadyHeader(h, options, switcher)
				: h.span.class("pl-2 text-xs font-semibold tracking-wide").children("Tuxedo")
		);

const RefreshFailure = <M>(h: Html.H<M>, reason: string, reading: boolean, retry: M) =>
	h.div
		.class("flex shrink-0 flex-wrap items-center gap-3 p-3 text-sm")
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

const WorkspaceView = <M>(
	h: Html.H<M>,
	options: ShellOptions<M>,
	session: ReadySession,
	switcher: SwitcherOptions<M>
) => {
	const projection = projectReader(session, options.reader.today, options.reader.state);
	const { messages } = options;
	const sheet = options.sidebarSheetOpen;
	const sidebar = h.div
		.key("sidebar")
		.class(sidebarFrameClass(options.sidebarOpen, sheet))
		.children(Sidebar(h, projection, options.reader, switcher));
	return h.div.class("relative flex min-h-0 min-w-0 flex-1 overflow-hidden").children(
		sheet &&
			h.div
				.key("sidebar-backdrop")
				.class(
					"fixed inset-x-0 top-(--window-toolbar-height) bottom-0 z-40 bg-black/10 supports-backdrop-filter:backdrop-blur-xs md:hidden"
				)
				.attr("aria-hidden", "true")
				.onMount(ReturnFocus({ to: SHEET_TOGGLE, from: SIDEBAR }))
				.on("click", messages.dismissSidebarSheet),
		sheet
			? sidebar.onMount(
					Dismissal.TrackDismissal({ reasons: ["escape-key"] }).pipe(
						Mount.map(() => messages.dismissSidebarSheet)
					)
				)
			: sidebar,
		h.main
			.key("content")
			.class(
				"flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
				sheet && "max-md:[interactivity:inert]"
			)
			.children(
				ReaderContent(h, projection, options.reader),
				options.readFailure !== null &&
					RefreshFailure(h, options.readFailure, options.reading, messages.retry).class("border-t"),
				StatusBar(h, projection, options.activity)
			)
	);
};

const Content = <M>(
	h: Html.H<M>,
	options: ShellOptions<M>,
	switcher: SwitcherOptions<M> | null,
	canNavigate: boolean
) => {
	const { shown, messages } = options;
	if (shown === null)
		return options.readFailure === null
			? Loading(h)
			: Unavailable(h, {
					title: "Could not load your Workspaces",
					message: options.readFailure,
					retry: messages.retry,
					reading: options.reading,
				});
	const session = shown.session;
	if (session.status === "unavailable")
		return Unavailable(h, {
			title: "Workspaces unavailable",
			message: session.error,
			retry: messages.refresh,
			reading: options.activity !== null,
		});
	if (session.status === "ready" && switcher !== null && !options.home)
		return WorkspaceView(h, options, session, switcher);
	return Home(h, {
		catalogue: session.catalogue,
		warning: session.status === "empty" ? session.warning : null,
		back: switcher?.active ?? null,
		state: options.workspace,
		canManage: options.canManage,
		canNavigate,
		activity: options.activity,
		messages,
	});
};

// The live region stays mounted so each new notice is announced.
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
							.class(ghostIconButton, "size-7")
							.attrs({ type: "button", "aria-label": "Dismiss" })
							.on("click", dismiss)
							.children(Icon(h, X))
					)
		);

export const Shell = <M>(h: Html.H<M>, options: ShellOptions<M>) => {
	const session = options.shown?.session;
	const canNavigate = options.canManage || options.activity === null;
	const catalogue =
		session !== undefined && session.status !== "unavailable" ? session.catalogue : null;
	const active =
		session?.status === "ready"
			? session.catalogue.workspaces.find(({ id }) => id === session.catalogue.active_workspace_id)
			: undefined;
	const switcher: SwitcherOptions<M> | null =
		catalogue !== null && active !== undefined
			? {
					catalogue,
					active,
					state: options.workspace,
					disabled: !options.canManage,
					canNavigate,
					messages: options.messages,
				}
			: null;
	const reader = switcher !== null && !options.home ? switcher : null;
	const failure = options.shown !== null && reader === null ? options.readFailure : null;
	const detached = reader === null ? DetachedDraft(h, options.reader.editor) : null;
	const dialogs = catalogue !== null && {
		catalogue,
		state: options.workspace,
		canManage: options.canManage,
		canNavigate,
		activity: options.activity,
		messages: options.messages,
	};
	return h.div
		.class(
			"flex h-dvh min-h-0 flex-col overflow-hidden bg-window-background font-normal antialiased"
		)
		.children(
			Header(h, options, reader),
			h.div
				.class(
					"relative m-1 flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border border-border bg-background shadow-sm"
				)
				.attr("data-slot", "app-inset")
				.children(
					failure !== null || detached !== null
						? h.div
								.class("flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden")
								.children(
									failure !== null &&
										RefreshFailure(h, failure, options.reading, options.messages.retry).class(
											"border-b"
										),
									detached,
									Content(h, options, switcher, canNavigate)
								)
						: Content(h, options, switcher, canNavigate),
					Notice(h, options.notice, reader !== null, options.messages.dismissNotice)
				),
			reader !== null && WorkspaceSwitcher(h, reader),
			dialogs && [CreationDialog(h, dialogs), RemovalDialog(h, dialogs)],
			DraftGuardDialog(h, options.guard)
		);
};
