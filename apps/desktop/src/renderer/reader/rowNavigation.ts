import { Effect } from "effect";
import { Mount } from "effect/ui";

const ITEM = "[data-virtual-list-item]";
const ROW_CONTROL = "input[type=checkbox]";
export const EDITOR_SLOT = "data-editor-slot";

const delta = ({ key }: KeyboardEvent) => (key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0);

const firstVisible = (viewport: HTMLElement) => {
	const top = viewport.getBoundingClientRect().top;
	return (
		[...viewport.querySelectorAll<HTMLElement>(ITEM)].find(
			(item) => item.getBoundingClientRect().bottom > top
		) ?? null
	);
};

function neighbour(viewport: HTMLElement, from: EventTarget | null, step: number) {
	if (from === viewport) return firstVisible(viewport);
	if (!(from instanceof HTMLInputElement) || !from.matches(ROW_CONTROL)) return null;
	const item = from.closest<HTMLElement>(ITEM);
	const index = Number(item?.dataset.index) + step;
	return viewport.querySelector<HTMLElement>(`${ITEM}[data-index="${index}"]`);
}

function moveFocus(viewport: HTMLElement, event: KeyboardEvent) {
	const step = delta(event);
	if (
		step === 0 ||
		event.defaultPrevented ||
		event.isComposing ||
		event.altKey ||
		event.ctrlKey ||
		event.metaKey ||
		event.shiftKey
	)
		return;
	const item = neighbour(viewport, event.target, step);
	const control = item?.hasAttribute(EDITOR_SLOT)
		? viewport.querySelector<HTMLElement>("textarea")
		: item?.querySelector<HTMLElement>(ROW_CONTROL);
	if (!item || !control) return;
	event.preventDefault();
	control.focus({ preventScroll: true });
	item.scrollIntoView({ block: "nearest" });
}

export const RowNavigation = Mount.make("RowNavigation", { args: {} }, (viewport: HTMLElement) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const listener = (event: KeyboardEvent) => moveFocus(viewport, event);
			viewport.addEventListener("keydown", listener);
			return listener;
		}),
		(listener) => Effect.sync(() => viewport.removeEventListener("keydown", listener))
	).pipe(Effect.andThen(Effect.never))
);
