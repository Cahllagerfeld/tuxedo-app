import type { Html } from "effect/ui/html";
import { LoaderCircle } from "lucide";
import type { ReaderProjection } from "../reader/projection";
import { Icon } from "./icon";
import type { Pending } from "./Shell";

/** File identity and whole-file counts; filtered counts belong to the List toolbar. */
export const StatusBar = <M>(
	h: Html.H<M>,
	reader: ReaderProjection,
	reading: boolean,
	pending: Pending
) => {
	const activity =
		pending === "completion"
			? "Saving…"
			: pending === "undo"
				? "Undoing…"
				: reading
					? "Refreshing…"
					: null;
	const { counts } = reader.summary;
	const parts = [
		`Workspace: ${reader.workspace.name}`,
		`Todo file: ${reader.fileName}`,
		`${counts.total} parsed`,
		`${counts.completed} completed`,
		`${counts.open} pending`,
		...(counts.skipped > 0
			? [`${counts.skipped} skipped line${counts.skipped === 1 ? "" : "s"}`]
			: []),
	];
	return h.footer
		.class(
			"flex h-8 shrink-0 items-center gap-2 overflow-hidden border-t border-border bg-background px-4 text-[11px] text-muted-foreground"
		)
		.attr("aria-label", "Reader status")
		.children(
			h.div
				.class("flex min-w-0 flex-1 items-center gap-2 overflow-hidden whitespace-nowrap")
				.children(
					parts.flatMap((part, index) => [
						index > 0 && h.span.key(`separator-${index}`).attr("aria-hidden", "true").children("·"),
						h.span.key(`part-${index}`).children(part),
					])
				),
			h.span
				.class("flex shrink-0 items-center gap-2 whitespace-nowrap")
				.attr("role", "status")
				.children(activity !== null && [Icon(h, LoaderCircle, "size-3 animate-spin"), activity])
		);
};
