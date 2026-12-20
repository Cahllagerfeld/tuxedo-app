import type { Html } from "effect/ui/html";
import { Circle, CircleCheck, List } from "lucide";
import { workspaceColorClasses } from "#lib/modules/workspace/ui/workspace-colors.ts";
import type { ReaderProjection } from "../reader/projection";
import { Icon } from "./icon";

const views = [
	{ label: "All", icon: List, count: "total" },
	{ label: "Open", icon: Circle, count: "open" },
	{ label: "Completed", icon: CircleCheck, count: "completed" },
] as const;

/**
 * Active workspace identity and whole-file counts. The List shows All items;
 * switching Workspaces and filtering are not offered yet, so nothing here acts.
 */
export const Sidebar = <M>(h: Html.H<M>, reader: ReaderProjection, id: string) =>
	h.aside
		.id(id)
		.class(
			"flex h-full w-(--sidebar-width) flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground"
		)
		.attr("aria-label", "Workspace")
		.children(
			h.div
				.class("flex h-12 shrink-0 items-center gap-2.5 border-b border-sidebar-border px-4")
				.children(
					h.span
						.class("size-2.5 shrink-0 rounded-full", workspaceColorClasses[reader.workspace.color])
						.attr("aria-hidden", "true"),
					h.div
						.class("flex min-w-0 flex-col")
						.children(
							h.span.class("truncate text-sm font-semibold").children(reader.workspace.name),
							h.span
								.class("truncate font-mono text-[11px] text-muted-foreground")
								.attr("title", reader.path)
								.children(reader.fileName)
						)
				),
			h.div.class("flex min-h-0 min-w-0 flex-1 flex-col gap-0 overflow-auto px-2 pt-3").children(
				h.section
					.class("relative flex w-full min-w-0 flex-col p-2")
					.attr("aria-labelledby", `${id}-overview`)
					.children(
						h.h2
							.id(`${id}-overview`)
							.class(
								"flex h-8 shrink-0 items-center rounded-md px-2 text-xs font-medium text-sidebar-foreground/70"
							)
							.children("Overview"),
						h.ul.class("space-y-0.5").children(
							views.map((view) =>
								h.li
									.key(view.label)
									.class(
										"flex h-8 w-full items-center gap-2 rounded-md px-2 text-sm",
										view.count === "total" && "bg-sidebar-accent text-sidebar-accent-foreground"
									)
									.attr("aria-current", view.count === "total" ? "true" : "false")
									.children(
										h.span.class("text-muted-foreground").children(Icon(h, view.icon)),
										h.span.children(view.label),
										h.span
											.class("ml-auto text-xs text-muted-foreground tabular-nums")
											.children(String(reader.summary.counts[view.count]))
									)
							)
						)
					)
			),
			h.footer
				.class("flex flex-col gap-0.5 p-4 text-xs text-muted-foreground")
				.children(
					h.span.class("font-medium text-sidebar-foreground").children("Tuxedo"),
					h.span.children("Your Todo files, in one place.")
				)
		);
