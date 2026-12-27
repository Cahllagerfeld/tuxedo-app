import { Effect, Schema, Stream } from "effect";
import { Mount } from "effect/ui";

import { DETACHED_FIELD, INLINE_FIELD } from "../editor/Editor";
import { ItemTarget, sameTarget } from "./state";

const ITEM = "[data-virtual-list-item]";
export const LIST_VIEWPORT = "data-todo-viewport";
const VIEWPORT = `[${LIST_VIEWPORT}]`;
const ROW_CONTROL = "input[type=checkbox]";
export const EDITOR_SLOT = "data-editor-slot";
// The viewport lists the line and raw text of every visible row, rendered or not, in List order.
export const LIST_ROWS = "data-rows";
// Changes when the rows may include changes made outside this app.
export const LIST_EXTERNAL = "data-external";
export const ROW_HEIGHT = 40;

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

function renderedControl(viewport: HTMLElement, { line, raw }: ItemTarget) {
	const item = viewport.querySelector<HTMLElement>(`${ITEM}[data-line="${line}"]`);
	return item?.dataset.raw === raw ? rowControl(item) : null;
}

type Listed = { readonly rows: string; readonly external: string | null };

const listed = (viewport: HTMLElement): Listed => ({
	rows: viewport.getAttribute(LIST_ROWS) ?? "",
	external: viewport.getAttribute(LIST_EXTERNAL),
});

const rowsOf = ({ rows }: Listed): readonly ItemTarget[] =>
	rows.split("\n").map((row) => {
		const space = row.indexOf(" ");
		return { line: Number(row.slice(0, space)), raw: row.slice(space + 1) };
	});

// Where `row` went: its exact raw line, unless copies make that a guess. Our own write rewrites a raw
// line in place, so then its line number still names it. After an external change that line may hold
// another item, and Space must not reach it.
function follow(before: Listed, after: Listed, row: ItemTarget): ItemTarget | undefined {
	const same = ({ raw }: ItemTarget) => raw === row.raw;
	const rows = rowsOf(after);
	const copies = rows.filter(same);
	const kept = copies.find((copy) => sameTarget(copy, row));
	if (kept !== undefined) return kept;
	if (copies.length === 1 && rowsOf(before).filter(same).length === 1) return copies[0];
	if (before.external !== after.external) return undefined;
	// Text that was already listed belongs to an item that moved here, as after a delete above it.
	const here = rows.find(({ line }) => line === row.line);
	const count = (list: readonly ItemTarget[]) => list.filter(({ raw }) => raw === here?.raw).length;
	return count(rows) > count(rowsOf(before)) ? here : undefined;
}

// Focuses the row now at `index` or just above it after our own write, else the List itself. After an
// external change the row at that place may be any item.
function focusSuccessor(viewport: HTMLElement, before: Listed, after: Listed, index: number) {
	const at = (place: number) =>
		rowControl(viewport.querySelector(`${ITEM}[data-index="${place}"]`));
	const control = before.external === after.external ? (at(index) ?? at(index - 1)) : null;
	(control ?? viewport).focus({ preventScroll: true });
}

// A write rebuilds its row, keyed by raw line, and the List hands focus to the row now at its index.
// Focus follows the same item instead, scrolling to it when it moved out of the rendered rows. Once the
// item is hidden, focus moves to the checkbox of the row that took its place, or after an external change
// to the List itself.
function followRows(viewport: HTMLElement, signal: AbortSignal) {
	let focused: HTMLElement | null = null;
	let pending: ItemTarget | null = null;
	let shown = listed(viewport);
	viewport.addEventListener(
		"focusin",
		({ target }) => {
			if (target !== viewport) pending = null;
			// The List's own fallback focus after removal is not a new choice of row.
			if (focused !== null && !focused.isConnected) return;
			const item = target instanceof Element ? target.closest<HTMLElement>(ITEM) : null;
			focused = item?.hasAttribute(EDITOR_SLOT) ? null : item;
		},
		{ signal }
	);
	const focusLine = (control: HTMLElement) => {
		control.focus({ preventScroll: true });
		control.closest(ITEM)?.scrollIntoView({ block: "nearest" });
	};
	const observer = new MutationObserver(() => {
		const before = shown;
		shown = listed(viewport);
		if (pending !== null) {
			const control = renderedControl(viewport, pending);
			if (document.activeElement !== viewport) pending = null;
			else if (control !== null) {
				pending = null;
				focusLine(control);
			}
		}
		if (focused === null || focused.isConnected) return;
		// The removed row still says where it was last shown.
		const { line, raw = "", index } = focused.dataset;
		focused = null;
		const active = document.activeElement;
		if (!focusLost() && !(active instanceof HTMLElement && viewport.contains(active))) return;
		const row = follow(before, shown, { line: Number(line), raw });
		if (row === undefined) return focusSuccessor(viewport, before, shown, Number(index));
		const control = renderedControl(viewport, row);
		if (control !== null) return focusLine(control);
		pending = row;
		const position = rowsOf(shown).findIndex((other) => other.line === row.line);
		viewport.focus({ preventScroll: true });
		viewport.scrollTop = position * ROW_HEIGHT - (viewport.clientHeight - ROW_HEIGHT) / 2;
	});
	observer.observe(viewport, {
		childList: true,
		subtree: true,
		attributeFilter: [LIST_ROWS, LIST_EXTERNAL],
	});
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

// A dialog about one row returns focus to that row, or to the one that took its place after our own
// write, when it closes and nothing else holds focus, as after a menu that opened it has gone. Without
// a target, focus goes to the List.
export const ReturnDialogFocus = Mount.make(
	"ReturnDialogFocus",
	{ args: { target: Schema.NullOr(ItemTarget) } },
	(_node: HTMLElement, { target }) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const viewport = document.querySelector<HTMLElement>(VIEWPORT);
				return viewport === null ? null : listed(viewport);
			}),
			(before) =>
				Effect.sync(() =>
					queueMicrotask(() => {
						const viewport = document.querySelector<HTMLElement>(VIEWPORT);
						if (viewport === null || before === null || !focusLost()) return;
						if (target === null) return viewport.focus({ preventScroll: true });
						const after = listed(viewport);
						const row = follow(before, after, target);
						const control = row && renderedControl(viewport, row);
						if (control) return control.focus({ preventScroll: true });
						const index = rowsOf(before).findIndex(({ line }) => line === target.line);
						focusSuccessor(viewport, before, after, index);
					})
				)
		).pipe(Effect.andThen(Effect.never))
);

function restoreFocus(viewport: HTMLElement | null, slot: ItemTarget, closed: string | null) {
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
	{ args: ItemTarget.fields },
	(node: HTMLElement, args, changes) =>
		Effect.gen(function* () {
			let slot: ItemTarget = args;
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
