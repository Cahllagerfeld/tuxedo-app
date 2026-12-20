import type { IconNode } from "lucide";
import type { Html } from "effect/ui/html";

type Attributes = Readonly<Record<string, string | number | undefined>>;

const strings = (attributes: Attributes) =>
	Object.fromEntries(
		Object.entries(attributes).flatMap(([name, value]) =>
			value === undefined ? [] : [[name, String(value)]]
		)
	);

// Lucide draws with these six shapes; an unknown one is a version mismatch.
function shape<M>(h: Html.H<M>, tag: string, attributes: Attributes) {
	const values = strings(attributes);
	switch (tag) {
		case "path":
			return h.path.attrs(values);
		case "circle":
			return h.circle.attrs(values);
		case "rect":
			return h.rect.attrs(values);
		case "line":
			return h.line.attrs(values);
		case "polyline":
			return h.polyline.attrs(values);
		case "polygon":
			return h.polygon.attrs(values);
		case "ellipse":
			return h.ellipse.attrs(values);
		default:
			throw new Error(`Unsupported Lucide shape: ${tag}`);
	}
}

/** A decorative Lucide icon in the current text color; labels belong to the surrounding control. */
export const Icon = <M>(h: Html.H<M>, node: IconNode, className = "size-4") =>
	h.svg
		.class("shrink-0", className)
		.attrs({
			viewBox: "0 0 24 24",
			fill: "none",
			stroke: "currentColor",
			"stroke-width": "2",
			"stroke-linecap": "round",
			"stroke-linejoin": "round",
			"aria-hidden": "true",
		})
		.children(node.map(([tag, attributes]) => shape(h, tag, attributes as Attributes)));
