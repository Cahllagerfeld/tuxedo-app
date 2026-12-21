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

const focusLost = () => {
	const active = document.activeElement;
	return active === null || active === document.body || !active.isConnected;
};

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

const rowControl = (item: Element | null) =>
	item === null || item.hasAttribute(EDITOR_SLOT)
		? null
		: item.querySelector<HTMLElement>(ROW_CONTROL);

// The row on `line`, else the one now at `index` or just above it, else the List itself.
function focusRow(viewport: HTMLElement, line: number, index: number) {
	const control =
		rowControl(viewport.querySelector(`${ITEM}[data-line="${line}"]`)) ??
		rowControl(viewport.querySelector(`${ITEM}[data-index="${index}"]`)) ??
		rowControl(viewport.querySelector(`${ITEM}[data-index="${index - 1}"]`));
	(control ?? viewport).focus({ preventScroll: true });
}

type Focused = { readonly item: HTMLElement; readonly line: number; readonly index: number };

// A write rebuilds its row, keyed by raw line, so focus there would fall to the page or the List.
// It returns to the row on the same line, or the row that took its place once it was hidden.
function followRows(viewport: HTMLElement, signal: AbortSignal) {
	let focused: Focused | null = null;
	viewport.addEventListener(
		"focusin",
		({ target }) => {
			const item = target instanceof Element ? target.closest<HTMLElement>(ITEM) : null;
			focused =
				item === null || item.hasAttribute(EDITOR_SLOT)
					? null
					: { item, line: Number(item.dataset.line), index: Number(item.dataset.index) };
		},
		{ signal }
	);
	const observer = new MutationObserver(() => {
		if (focused === null || focused.item.isConnected) return;
		const active = document.activeElement;
		const lost =
			focusLost() ||
			(active instanceof HTMLElement && viewport.contains(active) && active.closest(ITEM) === null);
		const { line, index } = focused;
		focused = null;
		if (lost) focusRow(viewport, line, index);
	});
	observer.observe(viewport, { childList: true, subtree: true });
	signal.addEventListener("abort", () => observer.disconnect());
}

export const RowNavigation = Mount.make("RowNavigation", { args: {} }, (viewport: HTMLElement) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const controller = new AbortController();
			viewport.addEventListener("keydown", (event) => moveFocus(viewport, event), {
				signal: controller.signal,
			});
			followRows(viewport, controller.signal);
			return controller;
		}),
		(controller) => Effect.sync(() => controller.abort())
	).pipe(Effect.andThen(Effect.never))
);

// A dialog about one row returns focus to that row when it closes and nothing else holds focus,
// as after a menu that opened it has gone.
export const ReturnDialogFocus = Mount.make(
	"ReturnDialogFocus",
	{ args: { line: Schema.Number } },
	(_node: HTMLElement, args) =>
		Effect.acquireRelease(Effect.void, () =>
			Effect.sync(() =>
				queueMicrotask(() => {
					const viewport = document.querySelector<HTMLElement>(VIEWPORT);
					if (viewport !== null && focusLost()) focusRow(viewport, args.line, -1);
				})
			)
		).pipe(Effect.andThen(Effect.never))
);

type Slot = { readonly line: number; readonly raw: string };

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
