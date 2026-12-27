import type { Html } from "effect/ui/html";
import { LoaderCircle } from "lucide";

import type { Catalogue } from "@tuxedo/contracts";

import { Icon } from "./icon";

export type Workspace = Catalogue["workspaces"][number];

export const workspaceColorClasses: Record<Workspace["color"], string> = {
	blue: "bg-blue-600 dark:bg-blue-400",
	green: "bg-green-600 dark:bg-green-400",
	amber: "bg-amber-600 dark:bg-amber-400",
	red: "bg-red-600 dark:bg-red-400",
	violet: "bg-violet-600 dark:bg-violet-400",
	pink: "bg-pink-600 dark:bg-pink-400",
	cyan: "bg-cyan-600 dark:bg-cyan-400",
	orange: "bg-orange-600 dark:bg-orange-400",
};

const ghost =
	"shrink-0 items-center justify-center rounded-[min(var(--radius-md),10px)] text-sm outline-none transition-all select-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:bg-muted/50 [app-region:no-drag]";
export const ghostIconButton = `inline-flex size-8 ${ghost}`;
export const ghostButton = `inline-flex h-8 gap-1.5 px-2.5 ${ghost} disabled:pointer-events-none disabled:opacity-50 data-disabled:cursor-default data-disabled:opacity-50 data-disabled:hover:bg-transparent data-disabled:hover:text-inherit`;
const button =
	"inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-2.5 text-sm font-medium whitespace-nowrap outline-none transition-all focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50";
export const outlineButton = `${button} border border-border bg-background shadow-xs hover:bg-muted dark:border-input dark:bg-input/30 dark:hover:bg-input/50`;
export const primaryButton = `${button} bg-primary text-primary-foreground hover:bg-primary/80`;
export const destructiveButton = `${button} bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30`;

export const sidebarSurface =
	"flex w-(--sidebar-width) shrink-0 flex-col bg-sidebar text-sidebar-foreground";
// The raised surface on the window frame. The sidebar stays on the frame beside it.
export const sheetSurface =
	"overflow-hidden rounded-xl border border-border bg-background shadow-sm";

export const menuPositioner = "z-50 m-0 overflow-visible border-0 bg-transparent p-0 outline-none";
const menuSurface =
	"min-w-56 rounded-lg border border-border bg-card text-sm text-card-foreground shadow-md outline-none [app-region:no-drag]";
export const menuPopup = `${menuSurface} max-h-(--available-height) overflow-y-auto p-1`;
// For a menu that can outgrow the window: its ScrollArea viewport takes the cap, less the border.
export const scrollingMenuPopup = `${menuSurface} flex flex-col overflow-hidden`;
export const scrollingMenuViewport = "max-h-[calc(var(--available-height)_-_2px)] min-w-0";
export const menuItem =
	"flex h-8 min-w-0 cursor-default items-center gap-2 rounded-md px-2 outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-accent data-highlighted:text-accent-foreground";

export const dialogBackdrop = "fixed inset-0 bg-black/10 supports-backdrop-filter:backdrop-blur-xs";
export const dialogViewport = "fixed inset-0 grid place-items-center p-4";
export const dialogPopup =
	"grid w-full max-w-md gap-5 rounded-xl border border-border bg-background p-6 text-sm text-foreground shadow-lg outline-none [app-region:no-drag]";

export const byCreation = (workspaces: readonly Workspace[]) =>
	workspaces.toSorted((left, right) => left.created_at.localeCompare(right.created_at));

export const WorkspaceDot = <M>(h: Html.H<M>, workspace: Workspace, size = "size-2.5") =>
	h.span
		.class("shrink-0 rounded-full", size, workspaceColorClasses[workspace.color])
		.attr("aria-hidden", "true");

export const Activity = <M>(h: Html.H<M>, activity: string | null) =>
	h.span
		.class("flex shrink-0 items-center gap-2 whitespace-nowrap")
		.attr("role", "status")
		.children(activity !== null && [Icon(h, LoaderCircle, "size-3 animate-spin"), activity]);
