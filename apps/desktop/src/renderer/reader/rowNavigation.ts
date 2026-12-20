import { Effect, Schema, Stream } from "effect";
import { Mount } from "effect/ui";

import { DETACHED_FIELD, INLINE_FIELD } from "../editor/Editor";

const ITEM = "[data-virtual-list-item]";
export const LIST_VIEWPORT = "data-todo-viewport";
const VIEWPORT = `[${LIST_VIEWPORT}]`;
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
	// From the viewport, or the list when the List gives it focus after the focused row left.
	if (from === viewport || (from instanceof HTMLUListElement && viewport.contains(from)))
		return firstVisible(viewport);
	// From a row's checkbox, or from the row itself after a click focused it, but never from its menu.
	if (!(from instanceof HTMLElement) || from.closest('[role="menu"]') !== null) return null;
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
		? viewport.querySelector<HTMLElement>(INLINE_FIELD)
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

type Slot = { readonly line: number; readonly raw: string };

const focusLost = () => {
	const active = document.activeElement;
	return active === null || active === document.body || !active.isConnected;
};

function restoreFocus(viewport: HTMLElement | null, slot: Slot, closed: string | null) {
	if (viewport === null || !viewport.isConnected || !focusLost()) return;
	const column = viewport.parentElement;
	const row = viewport.querySelector<HTMLElement>(`${ITEM}[data-line="${slot.line}"]`);
	const unchanged =
		closed !== null && (row?.dataset.raw === slot.raw || row?.dataset.raw === closed);
	const target =
		column?.querySelector<HTMLElement>(DETACHED_FIELD) ??
		column?.querySelector<HTMLElement>(INLINE_FIELD) ??
		(unchanged ? row?.querySelector<HTMLElement>(ROW_CONTROL) : null) ??
		viewport;
	target.focus();
}

const closes = (event: Event) =>
	event instanceof KeyboardEvent
		? !event.isComposing && (event.key === "Escape" || event.key === "Enter")
		: event.target instanceof Element && event.target.closest("button") !== null;

export const ReturnRowFocus = Mount.make(
	"ReturnRowFocus",
	{ args: { line: Schema.Number, raw: Schema.String } },
	(node: HTMLElement, args, changes) =>
		Effect.gen(function* () {
			let slot: Slot = args;
			let within = node.contains(document.activeElement);
			let intended = false;
			const viewport =
				node.closest<HTMLElement>(VIEWPORT) ??
				node.parentElement?.querySelector<HTMLElement>(VIEWPORT) ??
				null;
			yield* Effect.acquireRelease(
				Effect.sync(() => {
					const controller = new AbortController();
					const { signal } = controller;
					node.addEventListener("focusin", () => (within = true), { signal });
					node.addEventListener(
						"focusout",
						({ relatedTarget }) => {
							if (relatedTarget !== null) within = false;
						},
						{ signal }
					);
					node.addEventListener("input", () => (intended = false), { signal });
					const intent = (event: Event) => {
						if (event.target instanceof Node && node.contains(event.target) && closes(event))
							intended = true;
					};
					window.addEventListener("keydown", intent, { capture: true, signal });
					window.addEventListener("click", intent, { capture: true, signal });
					return controller;
				}),
				(controller) =>
					Effect.sync(() => {
						controller.abort();
						if (!within) return;
						const closed = intended
							? (node.querySelector<HTMLTextAreaElement>(INLINE_FIELD)?.value ?? null)
							: null;
						queueMicrotask(() => restoreFocus(viewport, slot, closed));
					})
			);
			yield* Stream.runForEach(changes, (next) => Effect.sync(() => (slot = next))).pipe(
				Effect.forkScoped
			);
			return yield* Effect.never;
		})
);
