import { createWorkspaceRequestSchema, type Catalogue } from "@tuxedo/contracts";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { AlertDialog, Button, Dialog, Field, Form, Input } from "effect/ui/kit";
import { FilePlus, FolderOpen } from "lucide";
import { workspaceColorClasses } from "#lib/modules/workspace/ui/workspace-colors.ts";
import { Icon } from "./icon";
import type { WorkspaceMessages } from "./switcher";
import {
	Activity,
	destructiveButton,
	dialogBackdrop,
	dialogPopup,
	dialogViewport,
	outlineButton,
	primaryButton,
} from "./ui";
import {
	WorkspaceAction,
	type WorkspaceColor,
	type WorkspaceForm,
	type WorkspaceState,
} from "./workspace";

export type DialogOptions<M> = {
	readonly catalogue: Catalogue;
	readonly state: WorkspaceState;
	readonly canManage: boolean;
	readonly canNavigate: boolean;
	readonly activity: string | null;
	readonly messages: WorkspaceMessages<M>;
};

const colors = Object.keys(workspaceColorClasses) as WorkspaceColor[];

const input =
	"h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30";
const label = "font-medium";
const fieldError = "text-destructive";

const issueAt = (
	issues: ReadonlyArray<{
		readonly message: string;
		readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
	}>,
	field: string
) =>
	issues.find((issue) => {
		const segment = issue.path?.[0];
		return (typeof segment === "object" ? segment.key : segment) === field;
	})?.message ?? null;

const requestOf = (form: WorkspaceForm) =>
	createWorkspaceRequestSchema.safeParse({
		name: form.name,
		color: form.color,
		todoPath: form.todoPath,
		...(form.creationToken === undefined ? {} : { creationToken: form.creationToken }),
	});

const Footer = <M, C extends View.Children<M>>(h: Html.H<M>, activity: string | null, buttons: C) =>
	h.div
		.class("flex flex-wrap items-center justify-end gap-2")
		.children(
			h.span.class("mr-auto text-xs text-muted-foreground").children(Activity(h, activity)),
			buttons
		);

type DialogParts<M> = Parameters<Parameters<typeof Dialog<M>>[1]["view"]>[0];

const CreationForm = <M>(
	h: Html.H<M>,
	dialog: DialogParts<M>,
	form: WorkspaceForm,
	{ canManage, canNavigate, activity, messages }: DialogOptions<M>
) => {
	const disabled = !canManage;
	const result = requestOf(form);
	const issues = form.submitted && !result.success ? result.error.issues : [];
	const nameError = issueAt(issues, "name");
	const pathError = issueAt(issues, "todoPath");
	return Form(h, {
		onEmit: () =>
			disabled
				? undefined
				: result.success
					? messages.createWorkspace(result.data)
					: messages.workspace(WorkspaceAction.SubmittedInvalid()),
		view: (parts) =>
			parts.root(h.form.class("grid gap-5")).children(
				h.div
					.class("grid gap-1.5")
					.children(
						dialog.title(h.h2.class("text-base font-medium")).children("New workspace"),
						dialog
							.description(h.p.class("text-muted-foreground"))
							.children(
								"Create an empty Todo file or open one you already use, then name the Workspace and pick a color."
							)
					),
				Field(h, {
					key: "name",
					props: { invalid: nameError !== null },
					view: (field) =>
						field.root(h.div.class("grid gap-2")).children(
							field.label(h.label.class(label)).children("Name"),
							Input(h, {
								element: field
									.control(h.input.class(input))
									.attrs({ autocomplete: "off", spellcheck: "false" }),
								props: { value: form.name, disabled },
								onUpdate: ({ value }) =>
									messages.workspace(WorkspaceAction.EditedName({ name: value })),
							}),
							field.error(h.p.class(fieldError))?.children(nameError)
						),
				}),
				h.div
					.class("grid gap-2")
					.attrs({ role: "group", "aria-labelledby": "new-workspace-file" })
					.children(
						h.span.id("new-workspace-file").class(label).children("Todo file"),
						h.div.class("grid gap-2 sm:grid-cols-2").children(
							h.button
								.class(outlineButton)
								.attrs({
									type: "button",
									"aria-invalid": pathError === null ? "false" : "true",
									"aria-describedby": "new-workspace-path",
								})
								.disabled(disabled)
								.on("click", messages.chooseFile("save"))
								.children(Icon(h, FilePlus), "Create a Todo file…"),
							h.button
								.class(outlineButton)
								.attrs({ type: "button", "aria-describedby": "new-workspace-path" })
								.disabled(disabled)
								.on("click", messages.chooseFile("open"))
								.children(Icon(h, FolderOpen), "Open a Todo file…")
						),
						h.p
							.id("new-workspace-path")
							.class("text-muted-foreground")
							.children(
								form.todoPath === ""
									? "Choose where to save a new file, or select an existing plain-text Todo file."
									: [
											form.creationToken === undefined ? "Existing file: " : "New file: ",
											h.span
												.class("font-mono text-xs break-all text-foreground")
												.children(form.todoPath),
										]
							),
						pathError !== null && h.p.class(fieldError).children(pathError)
					),
				h.div
					.class("grid gap-2")
					.attrs({ role: "group", "aria-labelledby": "new-workspace-color" })
					.children(
						h.span.id("new-workspace-color").class(label).children("Color"),
						h.div.class("flex flex-wrap gap-2").children(
							colors.map((color) =>
								h.button
									.key(color)
									.class(
										"size-6 rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50",
										workspaceColorClasses[color],
										form.color === color &&
											"ring-2 ring-foreground/60 ring-offset-2 ring-offset-background"
									)
									.attrs({
										type: "button",
										"aria-label": color[0]!.toUpperCase() + color.slice(1),
										"aria-pressed": form.color === color ? "true" : "false",
									})
									.disabled(disabled)
									.on("click", messages.workspace(WorkspaceAction.PickedColor({ color })))
							)
						)
					),
				form.error !== null && h.p.class(fieldError).attr("role", "alert").children(form.error),
				Footer(h, activity, [
					Button(h, { element: dialog.close(h.button), props: { disabled: !canNavigate } })
						.class(outlineButton)
						.children("Cancel"),
					Button(h, { props: { type: "submit", disabled } })
						.class(primaryButton)
						.children("Create workspace"),
				])
			),
	});
};

export const CreationDialog = <M>(h: Html.H<M>, options: DialogOptions<M>) => {
	const { form } = options.state;
	return Dialog(h, {
		key: "create-workspace",
		props: { open: form !== null, disablePointerDismissal: true },
		onEmit: (event) =>
			event._tag === "RequestedClose" && options.canNavigate
				? options.messages.workspace(WorkspaceAction.ClosedCreation())
				: undefined,
		view: (dialog) =>
			h.div
				.class("contents")
				.children(
					dialog
						.portal(h.div)
						?.children(
							dialog.backdrop(h.div.class(dialogBackdrop)),
							dialog
								.viewport(h.div.class(dialogViewport))
								.children(
									dialog
										.popup(h.div.class(dialogPopup))
										.children(form !== null && CreationForm(h, dialog, form, options))
								)
						)
				),
	});
};

export const RemovalDialog = <M>(h: Html.H<M>, options: DialogOptions<M>) => {
	const { removal } = options.state;
	const disabled = !options.canManage;
	const workspace =
		removal === null
			? undefined
			: options.catalogue.workspaces.find(({ id }) => id === removal.workspaceId);
	return AlertDialog(h, {
		key: "remove-workspace",
		props: { open: removal !== null },
		onEmit: (event) =>
			event._tag === "RequestedClose" && options.canNavigate
				? options.messages.workspace(WorkspaceAction.ClosedRemoval())
				: undefined,
		view: (dialog) =>
			h.div.class("contents").children(
				dialog.portal(h.div)?.children(
					dialog.backdrop(h.div.class(dialogBackdrop)),
					dialog.viewport(h.div.class(dialogViewport)).children(
						dialog.popup(h.div.class(dialogPopup)).children(
							removal !== null && [
								h.div
									.class("grid gap-1.5")
									.children(
										dialog
											.title(h.h2.class("text-base font-medium"))
											.children(`Remove ${workspace?.name ?? "this Workspace"}?`),
										dialog
											.description(h.p.class("text-muted-foreground"))
											.children(
												"Tuxedo forgets this Workspace. Its Todo file stays where it is, unchanged, and you can add it again later.",
												workspace !== undefined && [
													" ",
													h.span
														.class("font-mono text-xs break-all text-foreground")
														.children(workspace.todo_path),
												]
											)
									),
								removal.error !== null &&
									h.p.class(fieldError).attr("role", "alert").children(removal.error),
								Footer(h, options.activity, [
									dialog
										.initialFocus(dialog.close(h.button.class(outlineButton)))
										.disabled(!options.canNavigate)
										.children("Cancel"),
									h.button
										.class(destructiveButton)
										.attr("type", "button")
										.disabled(disabled || workspace === undefined)
										.on("click", options.messages.deleteWorkspace(removal.workspaceId))
										.children("Remove workspace"),
								]),
							]
						)
					)
				)
			),
	});
};
