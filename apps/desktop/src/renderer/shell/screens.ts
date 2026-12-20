import type { Catalogue } from "@tuxedo/contracts";
import type { Html } from "effect/ui/html";
import { FolderOpen, LoaderCircle, TriangleAlert } from "lucide";
import { workspaceColorClasses } from "#lib/modules/workspace/ui/workspace-colors.ts";
import { Icon } from "./icon";

const emptyRoot =
	"flex min-h-full w-full min-w-0 flex-1 flex-col items-center justify-center gap-4 p-12 text-center text-balance";
const emptyMedia =
	"flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground";
const outlineButton =
	"inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-sm font-medium whitespace-nowrap shadow-xs outline-none transition-all hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 dark:border-input dark:bg-input/30 dark:hover:bg-input/50";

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

/**
 * Setup and recovery screen without a loaded Todo file. Lists the saved
 * Workspaces for orientation; opening and creating them are not offered yet.
 */
export const Home = <M>(h: Html.H<M>, catalogue: Catalogue, warning: string | null) => {
	const { workspaces } = catalogue;
	return h.div.class("min-h-0 min-w-0 flex-1 overflow-auto").children(
		h.section
			.class("mx-auto flex w-full max-w-4xl flex-col px-6 py-12 sm:px-12 sm:py-20")
			.attr("aria-label", "Workspace home")
			.children(
				h.header
					.class("mb-10")
					.children(
						h.p
							.class("mb-4 text-xs font-semibold tracking-[0.18em] text-muted-foreground uppercase")
							.children("A place for your Todo files"),
						h.h1
							.class("text-4xl font-semibold tracking-tight sm:text-5xl")
							.children("Your workspaces."),
						h.p
							.class("mt-4 max-w-md text-base leading-relaxed text-muted-foreground")
							.children(
								workspaces.length
									? "No Workspace is open. These are your saved Workspaces."
									: "No Workspace is open and none are saved yet."
							)
					),
				warning !== null &&
					h.div
						.class("mb-6 grid w-full gap-0.5 rounded-lg border px-4 py-3 text-left text-sm")
						.attr("role", "alert")
						.children(
							h.p.class("font-medium").children("Workspace unavailable"),
							h.p.class("text-muted-foreground").children(warning)
						),
				workspaces.length
					? [
							h.h2
								.key("heading")
								.class("mb-3 text-xs font-medium text-muted-foreground")
								.children("Saved workspaces"),
							h.ul
								.key("workspaces")
								.class("flex flex-col gap-3")
								.attr("aria-label", "Saved workspaces")
								.children(
									workspaces.map((workspace) =>
										h.li
											.key(workspace.id)
											.class(
												"flex min-w-0 items-center gap-4 rounded-xl border bg-background p-5 sm:gap-5"
											)
											.children(
												h.span
													.class(
														"size-4 shrink-0 rounded-full",
														workspaceColorClasses[workspace.color]
													)
													.attr("aria-hidden", "true"),
												h.span
													.class("flex min-w-0 flex-1 flex-col gap-1.5")
													.children(
														h.span
															.class("truncate text-base font-semibold")
															.children(workspace.name),
														h.span
															.class("truncate font-mono text-xs text-muted-foreground")
															.children(workspace.todo_path)
													),
												workspace.id === catalogue.active_workspace_id &&
													h.span
														.class(
															"hidden shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground sm:inline"
														)
														.children("Last opened")
											)
									)
								),
						]
					: h.div
							.class(
								"flex flex-col items-center rounded-2xl border border-dashed bg-muted/20 px-6 py-14 text-center sm:py-20"
							)
							.children(
								h.div
									.class(
										"mb-6 flex size-16 items-center justify-center rounded-2xl border bg-background shadow-sm"
									)
									.children(Icon(h, FolderOpen, "size-7 text-muted-foreground")),
								h.h2.class("text-xl font-semibold tracking-tight").children("No workspace open"),
								h.p
									.class("mt-2 max-w-xs text-sm leading-relaxed text-muted-foreground")
									.children("Workspaces you create will appear here.")
							)
			)
	);
};
