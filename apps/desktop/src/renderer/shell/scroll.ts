import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { ScrollArea } from "effect/ui/kit";

// ScrollArea's scrollbar: a thin thumb shown while the area is hovered or scrolling.
export const scrollbarTrack =
	"z-10 flex w-2.5 p-0.5 opacity-0 transition-opacity duration-300 data-hovering:opacity-100 data-scrolling:opacity-100 data-scrolling:duration-0";
export const scrollbarThumb = "w-full rounded-full bg-foreground/20 hover:bg-foreground/35";
// The content keeps the viewport's width, so text wraps as in a native scroller rather than scrolling sideways.
export const scrollContent = "min-w-0!";

export type ScrollableOptions = {
	// Defaults fill a flex column; a box that grows with its content up to a cap passes its own,
	// with the cap on the viewport, the element that scrolls.
	readonly root?: string;
	readonly viewport?: string;
	readonly content: string;
	// Off where the content's own controls already take focus and scroll themselves into view.
	readonly tabStop: boolean;
};

// A vertical scroller with the shared scrollbar in place of the native one.
export const Scrollable = <M, C extends View.Children<M>>(
	h: Html.H<M>,
	options: ScrollableOptions,
	children: C
) =>
	ScrollArea(h, {
		view: (area) =>
			area.root(h.div.class(options.root ?? "flex min-h-0 min-w-0 flex-1 flex-col")).children(
				area
					.viewport(
						h.div.class(
							options.viewport ?? "min-h-0 min-w-0 flex-1",
							"outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
						)
					)
					.attrs(options.tabStop ? {} : { tabindex: "-1" })
					.children(area.content(h.div.class(scrollContent, options.content)).children(children)),
				area.scrollbar({ element: h.div.class(scrollbarTrack), thumb: h.div.class(scrollbarThumb) })
			),
	});
