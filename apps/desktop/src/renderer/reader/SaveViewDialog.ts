import type { Html } from "effect/ui/html";
import { Dialog, Field, Form, Input } from "effect/ui/kit";

import type { ReaderProjection } from "./projection";
import { ReaderAction, type ReaderOptions } from "./state";
import { ghost, input, outlineButton } from "./styles";

export const ViewsError = <M>(h: Html.H<M>, options: ReaderOptions<M>, className: string) =>
	options.viewsError !== null &&
	h.div
		.class("flex flex-wrap items-center gap-2", className)
		.children(
			h.p
				.class("min-w-0 flex-1 text-xs text-destructive")
				.attr("role", "alert")
				.children(options.viewsError),
			h.button
				.class(outlineButton)
				.attr("type", "button")
				.disabled(options.viewsLoading)
				.on("click", options.retryViews)
				.children("Retry saved views")
		);

export const SaveViewDialog = <M>(
	h: Html.H<M>,
	reader: ReaderProjection,
	options: ReaderOptions<M>
) => {
	const form = options.state.viewForm;
	const close = options.change(ReaderAction.ClosedViewForm());
	const submit = () => {
		if (!options.canWriteViews) return undefined;
		const name = form?.name.trim() ?? "";
		if (name === "")
			return options.change(ReaderAction.RejectedViewName({ message: "Enter a view name." }));
		if (options.views.some((view) => view.name.toLowerCase() === name.toLowerCase()))
			return options.change(
				ReaderAction.RejectedViewName({ message: "A saved view with this name already exists." })
			);
		return options.saveView(name, reader.filters);
	};
	return Dialog(h, {
		props: { open: form !== null },
		onEmit: {
			RequestedOpen: () => undefined,
			RequestedClose: () => close,
			Settled: () => undefined,
		},
		view: (dialog) =>
			h.div.class("contents").children(
				dialog.portal(h.div)?.children(
					dialog.backdrop(
						h.div.class("fixed inset-0 z-50 bg-black/10 supports-backdrop-filter:backdrop-blur-xs")
					),
					dialog.viewport(h.div.class("fixed inset-0 z-50 grid place-items-center p-4")).children(
						dialog
							.popup(
								h.div.class(
									"grid w-full max-w-sm gap-4 rounded-xl border border-border bg-background p-5 text-sm shadow-lg outline-none"
								)
							)
							.children(
								h.div.children(
									dialog.title(h.h2.class("text-base font-medium")).children("Save current view"),
									dialog
										.description(h.p.class("mt-1 text-muted-foreground"))
										.children(
											"Save the current search, completion status and filters for this Workspace. Date categories stay relative to today."
										)
								),
								Form(h, {
									onEmit: { Submitted: submit },
									view: (formParts) =>
										formParts.root(h.form.class("grid gap-4")).children(
											Field(h, {
												props: { invalid: form !== null && form.error !== null },
												view: (field) =>
													field.root(h.div.class("grid gap-1.5")).children(
														field.label(h.label.class("font-medium")).children("View name"),
														Input(h, {
															element: field.control(h.input),
															props: { value: form?.name ?? "" },
															onUpdate: ({ value }) =>
																options.change(ReaderAction.UpdatedViewName({ name: value })),
														})
															.class(input)
															.attr("autocomplete", "off"),
														field
															.error(h.p.class("text-xs text-destructive"))
															?.children(form?.error ?? "")
													),
											}),
											ViewsError(h, options, "") ||
												(options.viewsLoading &&
													h.p
														.class("text-xs text-muted-foreground")
														.attr("role", "status")
														.children("Checking saved views…")),
											h.div
												.class("flex justify-end gap-2")
												.children(
													dialog.close(h.button.class(outlineButton, "h-8")).children("Cancel"),
													h.button
														.class(
															ghost,
															"h-8 bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground"
														)
														.attr("type", "submit")
														.disabled(!options.canWriteViews)
														.children("Save view")
												)
										),
								})
							)
					)
				)
			),
	});
};
