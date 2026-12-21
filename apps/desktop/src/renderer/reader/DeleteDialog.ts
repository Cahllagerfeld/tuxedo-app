import type { Html } from "effect/ui/html";
import { AlertDialog } from "effect/ui/kit";

import type { TodoItem } from "@tuxedo/contracts/todo";

import { modKey } from "../editor/Editor";
import { EditorAction } from "../editor/state";
import { Scrollable } from "../shell/scroll";
import {
	destructiveButton,
	dialogBackdrop,
	dialogPopup,
	dialogViewport,
	outlineButton,
} from "../shell/ui";
import type { ReaderProjection } from "./projection";
import { ReturnDialogFocus } from "./rowNavigation";
import { ReaderAction, sameTarget, targetOf, type ReaderOptions } from "./state";

const LISTED = 5;

const doomed = (reader: ReaderProjection, options: ReaderOptions<unknown>): readonly TodoItem[] => {
	const request = options.state.deleting;
	if (request === null) return [];
	if (request === "selection") return reader.selected;
	const item = reader.visible.find((candidate) => sameTarget(request, targetOf(candidate)));
	return item === undefined ? [] : [item];
};

export const DeleteDialog = <M>(
	h: Html.H<M>,
	reader: ReaderProjection,
	options: ReaderOptions<M>
) => {
	const { deleting } = options.state;
	const { editor } = options;
	const items = doomed(reader, options);
	const count = items.length;
	const confirm =
		deleting === null
			? null
			: editor.send(
					deleting === "selection"
						? EditorAction.DeletedSelection()
						: EditorAction.Deleted({ target: deleting })
				);
	const returnFocus = ReturnDialogFocus(
		deleting === null || deleting === "selection" ? { line: -1, raw: "" } : deleting
	);
	return AlertDialog(h, {
		key: "delete-todo",
		props: { open: deleting !== null },
		onEmit: (event) =>
			event._tag === "RequestedClose" ? options.change(ReaderAction.ClosedDelete()) : undefined,
		view: (dialog) =>
			h.div.class("contents").children(
				dialog.portal(h.div)?.children(
					dialog.backdrop(h.div.class(dialogBackdrop, "z-50")),
					dialog.viewport(h.div.class(dialogViewport, "z-50")).children(
						dialog.popup(h.div.class(dialogPopup).onMount(returnFocus)).children(
							h.div
								.class("grid gap-1.5")
								.children(
									dialog
										.title(h.h2.class("text-base font-medium"))
										.children(
											count === 1 ? "Delete this Todo item?" : `Delete ${count} Todo items?`
										),
									dialog
										.description(h.p.class("text-muted-foreground"))
										.children(
											`${count === 1 ? "Its line is" : "Their lines are"} removed from ${reader.fileName}. Undo (${modKey}Z) restores ${count === 1 ? "it" : "them"} until the next change.`
										)
								),
							Scrollable(
								h,
								{
									root: "flex min-w-0 flex-col rounded-md border border-border bg-muted/40",
									viewport: "max-h-40 min-w-0",
									content: "",
									tabStop: true,
								},
								[
									h.ul.class("grid gap-1 p-2 font-mono text-xs").children(
										items
											.slice(0, LISTED)
											.map((item) =>
												h.li
													.key(`${item.line_number}`)
													.class("truncate")
													.attr("title", item.raw)
													.children(item.raw)
											),
										count > LISTED &&
											h.li
												.class("font-sans text-muted-foreground")
												.children(`and ${count - LISTED} more`)
									),
								]
							),
							h.div.class("flex justify-end gap-2").children(
								dialog.initialFocus(dialog.close(h.button.class(outlineButton))).children("Cancel"),
								h.button
									.class(destructiveButton)
									.attr("type", "button")
									.disabled(!options.canWrite || editor.saving || count === 0)
									.on("click", () => confirm ?? undefined)
									.children(count === 1 ? "Delete" : `Delete ${count}`)
							)
						)
					)
				)
			),
	});
};
