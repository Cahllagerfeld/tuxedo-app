import type { Html } from "effect/ui/html";
import { AlertDialog } from "effect/ui/kit";

import { Scrollable } from "./scroll";
import {
	destructiveButton,
	dialogBackdrop,
	dialogPopup,
	dialogViewport,
	outlineButton,
} from "./ui";

export type DraftGuardOptions<M> = {
	readonly text: string;
	readonly canDiscard: boolean;
	readonly returnToDraft: M;
	readonly discard: M;
};

export const DraftGuardDialog = <M>(h: Html.H<M>, guard: DraftGuardOptions<M> | null) =>
	AlertDialog(h, {
		key: "draft-guard",
		props: { open: guard !== null },
		onEmit: (event) => (event._tag === "RequestedClose" ? guard?.returnToDraft : undefined),
		view: (dialog) =>
			h.div.class("contents").children(
				dialog.portal(h.div)?.children(
					dialog.backdrop(h.div.class(dialogBackdrop)),
					dialog.viewport(h.div.class(dialogViewport)).children(
						dialog.popup(h.div.class(dialogPopup)).children(
							guard !== null && [
								h.div.class("grid gap-1.5").children(
									dialog
										.title(h.h2.class("text-base font-medium"))
										.children("Discard unsaved Todo text?"),
									dialog
										.description(h.p.class("text-muted-foreground"))
										.children(
											"This text has not been saved to the Todo file. Return to it to save or copy it first."
										),
									Scrollable(
										h,
										{
											root: "flex min-w-0 flex-col rounded-md bg-muted",
											viewport: "max-h-24 min-w-0",
											content: "",
											tabStop: true,
										},
										[
											h.p
												.class(
													"px-2 py-1.5 font-mono text-xs break-all whitespace-pre-wrap text-foreground select-text"
												)
												.children(guard.text),
										]
									)
								),
								h.div
									.class("flex flex-wrap items-center justify-end gap-2")
									.children(
										dialog
											.initialFocus(dialog.close(h.button.class(outlineButton)))
											.children("Return to draft"),
										h.button
											.class(destructiveButton)
											.attr("type", "button")
											.disabled(!guard.canDiscard)
											.on("click", guard.discard)
											.children("Discard and continue")
									),
							]
						)
					)
				)
			),
	});
