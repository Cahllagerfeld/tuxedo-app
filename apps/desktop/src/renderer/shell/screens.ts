import type { Html } from "effect/ui/html";
import { ArrowLeft, FolderOpen, LoaderCircle, Plus, TriangleAlert } from "lucide";

import type { Catalogue } from "@tuxedo/contracts";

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
import { WorkspaceAction, type WorkspaceState } from "./workspace";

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

export type HomeOptions<M> = {
	readonly catalogue: Catalogue;
	readonly warning: string | null;
	readonly back: Workspace | null;
	readonly state: WorkspaceState;
	readonly canManage: boolean;
	readonly canNavigate: boolean;
	readonly activity: string | null;
	readonly messages: WorkspaceMessages<M>;
};

const rowBadge = (workspace: Workspace, { catalogue, back, warning }: HomeOptions<unknown>) =>
	workspace.id !== catalogue.active_workspace_id
		? null
		: back !== null
			? "Open now"
			: warning !== null
				? "Unavailable"
				: "Last opened";

const WorkspaceRow = <M>(h: Html.H<M>, workspace: Workspace, options: HomeOptions<M>) => {
	const badge = rowBadge(workspace, options);
	const disabled = !options.canManage;
	const current = workspace.id === options.back?.id;
	return h.li
		.key(workspace.id)
		.class(
			"flex min-w-0 items-center gap-2 rounded-xl border bg-background pr-3 transition-colors hover:bg-muted/40"
		)
		.children(
			h.button
				.class(
					"flex min-w-0 flex-1 items-center gap-4 rounded-xl p-5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 sm:gap-5"
				)
				.attrs({
					type: "button",
					"aria-label": `${current ? "Back to" : "Open"} ${workspace.name}`,
				})
				.disabled(current ? !options.canNavigate : disabled)
				.on("click", options.messages.switchWorkspace(workspace.id))
				.children(
					WorkspaceDot(h, workspace, "size-4"),
					h.span
						.class("flex min-w-0 flex-1 flex-col gap-1.5")
						.children(
							h.span.class("truncate text-base font-semibold").children(workspace.name),
							h.span
								.class("truncate font-mono text-xs text-muted-foreground")
								.attr("title", workspace.todo_path)
								.children(workspace.todo_path)
						),
					badge !== null &&
						h.span
							.class(
								"hidden shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground sm:inline",
								badge === "Unavailable" && "bg-destructive/10 text-destructive"
							)
							.children(badge)
				),
			WorkspaceOptions(h, workspace, {
				state: options.state,
				disabled,
				messages: options.messages,
			})
		);
};

export const Home = <M>(h: Html.H<M>, options: HomeOptions<M>) => {
	const { catalogue, warning, back, messages } = options;
	const workspaces = byCreation(catalogue.workspaces);
	const disabled = !options.canManage;
	const create = h.button
		.class(primaryButton, "h-9 gap-2 px-4")
		.attr("type", "button")
		.disabled(disabled)
		.on("click", messages.workspace(WorkspaceAction.StartedCreation()))
		.children(Icon(h, Plus), "New workspace");
	return Scrollable(h, { content: "", tabStop: false }, [
		h.section
			.class("mx-auto flex w-full max-w-4xl flex-col px-6 py-12 sm:px-12 sm:py-20")
			.attr("aria-label", "Workspace home")
			.children(
				back !== null &&
					h.button
						.class(outlineButton, "mb-8 self-start")
						.attr("type", "button")
						.disabled(!options.canNavigate)
						.on("click", messages.switchWorkspace(back.id))
						.children(Icon(h, ArrowLeft), `Back to ${back.name}`),
				h.header
					.class("mb-10 flex flex-wrap items-end justify-between gap-6")
					.children(
						h.div.children(
							h.p
								.class(
									"mb-4 text-xs font-semibold tracking-[0.18em] text-muted-foreground uppercase"
								)
								.children("A place for your Todo files"),
							h.h1
								.class("text-4xl font-semibold tracking-tight sm:text-5xl")
								.children("Your workspaces."),
							h.p
								.class("mt-4 max-w-md text-base leading-relaxed text-muted-foreground")
								.children(
									workspaces.length
										? "Pick a Workspace and get back to what matters."
										: "A clearer view of what’s next. Start fresh or bring your own Todo file."
								)
						),
						workspaces.length > 0 && create
					),
				h.div
					.class("mb-4 min-h-5 text-xs text-muted-foreground")
					.children(Activity(h, options.activity)),
				warning !== null &&
					h.div
						.class(
							"mb-6 flex flex-wrap items-center gap-3 rounded-lg border border-destructive/30 px-4 py-3 text-left text-sm"
						)
						.attr("role", "alert")
						.children(
							h.div
								.class("grid min-w-0 flex-1 gap-0.5")
								.children(
									h.p.class("font-medium text-destructive").children("Workspace unavailable"),
									h.p.class("text-muted-foreground").children(warning)
								),
							catalogue.active_workspace_id !== null &&
								h.button
									.class(outlineButton)
									.attr("type", "button")
									.disabled(!options.canNavigate)
									.on("click", messages.refresh)
									.children("Try again")
						),
				workspaces.length
					? [
							h.h2
								.key("heading")
								.id("saved-workspaces")
								.class("mb-3 text-xs font-medium text-muted-foreground")
								.children("Saved workspaces"),
							h.ul
								.key("workspaces")
								.class("flex flex-col gap-3")
								.attr("aria-labelledby", "saved-workspaces")
								.children(workspaces.map((workspace) => WorkspaceRow(h, workspace, options))),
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
									.children(
										"Create a Todo file or open an existing one. Give your Workspace a name and a color."
									),
								h.div.class("mt-7").children(create)
							)
			),
	]);
};
