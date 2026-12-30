import { Component } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { Check, LoaderCircle, Pencil, Plus, TriangleAlert, X } from "lucide";

import { iconButton, outlineButton, primaryButton } from "../reader/styles";
import { Icon } from "../shell/icon";
import type { Suggestion } from "./autocomplete";
import { EditorAction, type EditorOptions } from "./state";
import type { Focus } from "./transitions";

export const quickAddRef = Html.ref("QuickAdd", "textarea");
export const inlineRef = Html.ref("InlineEditor", "textarea");

const refOf = (focus: Focus) => (focus === "quickAdd" ? quickAddRef : inlineRef);
export const focusOn = (focus: Focus) => HtmlCommand.focus(refOf(focus), () => Component.noop);
export const placeCaret = (focus: Focus, start: number) =>
	HtmlCommand.select(refOf(focus), () => Component.noop, { start });

export const INLINE_FIELD = "textarea[data-inline-editor]";
export const DETACHED_FIELD = "textarea[data-detached-draft]";
const LINE_BREAK = /[\r\n]/;

type Slot = {
	readonly ref: typeof quickAddRef;
	readonly errorId: string;
	readonly listId: string;
	readonly anchor: string;
	readonly positionAnchor: string;
	readonly tokenAnchor: string;
	readonly tokenPosition: string;
	/** The field's padding, border and line height, so the mirrored text lines up with it. */
	readonly mirror: string;
};

const quickAddSlot: Slot = {
	ref: quickAddRef,
	errorId: "quick-add-error",
	listId: "quick-add-suggestions",
	anchor: "[anchor-name:--quick-add]",
	positionAnchor: "[position-anchor:--quick-add]",
	tokenAnchor: "[anchor-name:--quick-add-token]",
	tokenPosition: "[position-anchor:--quick-add-token]",
	mirror: "leading-6",
};

const inlineSlot: Slot = {
	ref: inlineRef,
	errorId: "inline-editor-error",
	listId: "inline-editor-suggestions",
	anchor: "[anchor-name:--inline-editor]",
	positionAnchor: "[position-anchor:--inline-editor]",
	tokenAnchor: "[anchor-name:--inline-editor-token]",
	tokenPosition: "[position-anchor:--inline-editor-token]",
	mirror: "pl-[calc(0.5rem+1px)] leading-[1.625rem]",
};

const collapsedCaret = ({ selectionStart, selectionEnd }: Html.SelectionPayload) =>
	selectionStart !== null && selectionStart === selectionEnd ? selectionStart : null;

export const modKey = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? "") ? "⌘" : "Ctrl+";

const lineBreakMessage = (text: string) => {
	const lines = text.split(/\r\n|\r|\n/).filter((line) => line.trim() !== "").length;
	return lines > 1
		? `The pasted text has ${lines} lines. Add or edit one Todo item at a time.`
		: "A Todo item is a single line. Paste or type it without a line break.";
};

const field =
	"min-w-0 flex-1 resize-none overflow-x-auto overflow-y-hidden bg-transparent font-mono text-[0.8125rem] whitespace-pre outline-none [scrollbar-width:none] placeholder:font-sans placeholder:text-sm placeholder:text-muted-foreground read-only:text-muted-foreground";

const LineField = <M>(h: Html.H<M>, editor: EditorOptions<M>, slot: Slot, label: string) => {
	const { draft, send, completing, suggestions, highlighted, enterAccepts } = editor;
	const invalid = draft?.error != null;
	const open = suggestions.length > 0;
	const suggestionKey = (key: string, shift: boolean) => {
		if (!open) return undefined;
		const step = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
		if (step !== 0)
			return EditorAction.HighlightedSuggestion({
				index: (highlighted + step + suggestions.length) % suggestions.length,
			});
		return (key === "Tab" && !shift) || (key === "Enter" && enterAccepts)
			? EditorAction.AcceptedSuggestion({ suggestion: suggestions[highlighted].value })
			: undefined;
	};
	return h.textarea
		.ref(slot.ref)
		.class(slot.anchor)
		.attrs({
			rows: "1",
			wrap: "off",
			spellcheck: "false",
			autocomplete: "off",
			autocapitalize: "off",
			"aria-label": label,
			"aria-invalid": `${invalid}`,
			"aria-describedby": invalid ? slot.errorId : undefined,
			"aria-autocomplete": "list",
			"aria-controls": open ? slot.listId : undefined,
			"aria-activedescendant": open ? `${slot.listId}-${highlighted}` : undefined,
			"aria-busy": `${editor.saving}`,
			readonly: editor.saving ? "" : undefined,
		})
		.value(draft?.text ?? "")
		.on("input", (input) =>
			send(
				LINE_BREAK.test(input.value)
					? EditorAction.InvalidInput({ message: lineBreakMessage(input.value) })
					: EditorAction.ChangedText({
							text: input.value,
							caret: input.composing ? null : collapsedCaret(input),
						})
			)
		)
		.on("selectionchange", (selection) =>
			completing ? send(EditorAction.MovedCaret({ caret: collapsedCaret(selection) })) : undefined
		)
		.on("blur", () => (completing ? send(EditorAction.DismissedSuggestions()) : undefined))
		.on("scroll", ({ left }) =>
			draft !== null ? send(EditorAction.Scrolled({ left })) : undefined
		)
		.on(
			"paste",
			({ text }) =>
				LINE_BREAK.test(text)
					? send(EditorAction.InvalidInput({ message: lineBreakMessage(text) }))
					: undefined,
			{ preventDefault: true }
		)
		.on(
			"keydown",
			({ key, composing, shift, alt, ctrl, meta }) => {
				if (composing) return undefined;
				if (open && key === "Escape") return send(EditorAction.DismissedSuggestions());
				const suggestion = alt || ctrl || meta ? undefined : suggestionKey(key, shift);
				if (suggestion !== undefined) return send(suggestion);
				if (key === "Enter") return send(EditorAction.Submitted());
				return key === "Escape" && draft !== null ? send(EditorAction.Discarded()) : undefined;
			},
			{ preventDefault: true }
		);
};

const listLabel: Record<Suggestion["kind"], string> = {
	"+": "Project suggestions",
	"@": "Context suggestions",
	"due:": "Due date suggestions",
	"t:": "Show from date suggestions",
};

/** Date options show their friendly label and the ISO date that Tab or click inserts. */
const SuggestionContent = <M>(h: Html.H<M>, suggestion: Suggestion) =>
	suggestion.date === undefined
		? suggestion.value
		: [
				h.span.class("truncate font-sans").children(suggestion.label),
				h.span.class("shrink-0 text-muted-foreground").children(suggestion.date),
			];

const shortcut = <M>(h: Html.H<M>, text: string) => h.code.class("font-mono").children(text);

/** Describes the date shortcuts outside the listbox, so it is never an option. Clicking it keeps focus in the field. */
const DateHint = <M>(h: Html.H<M>, id: string) =>
	h.p
		.key("hint")
		.class(
			"mt-1 border-t border-border px-2 pt-1.5 pb-0.5 text-xs text-muted-foreground select-none"
		)
		.attr("id", id)
		.on("mousedown", () => undefined, { preventDefault: "always" })
		.children(
			"Try ",
			shortcut(h, "fri"),
			", ",
			shortcut(h, "3d"),
			", ",
			shortcut(h, "2w"),
			" or ",
			shortcut(h, "1m")
		);

/**
 * An invisible copy of the text before the token, laid over the field and shifted by its scroll.
 * Capped at the field's width, its trailing anchor spans the field's height at the token's start,
 * clamped to the field when the token is scrolled out of view, so the suggestions open below it.
 */
const TokenAnchor = <M>(h: Html.H<M>, editor: EditorOptions<M>, slot: Slot) => {
	const { draft, suggestions, tokenStart } = editor;
	if (draft === null || suggestions.length === 0) return null;
	return h.div
		.key("token-anchor")
		.class(
			slot.positionAnchor,
			slot.mirror,
			"pointer-events-none fixed m-0 w-max font-mono text-[0.8125rem] whitespace-pre opacity-0 [height:anchor-size(height)] [max-width:anchor-size(width)] [top:anchor(top)] [left:anchor(left)] [position-visibility:anchors-visible]"
		)
		.attr("aria-hidden", "true")
		.children(
			h.span.style({ marginLeft: `${-draft.scroll}px` }).children(draft.text.slice(0, tokenStart)),
			h.span.class(slot.tokenAnchor, "absolute inset-y-0 left-full w-px")
		);
};

const Suggestions = <M>(h: Html.H<M>, editor: EditorOptions<M>, slot: Slot) => {
	const { suggestions, highlighted, send } = editor;
	if (suggestions.length === 0) return null;
	const { kind } = suggestions[0];
	const hintId = kind === "due:" || kind === "t:" ? `${slot.listId}-hint` : undefined;
	return h.div
		.key("suggestions")
		.popover("manual", true)
		.class(
			slot.tokenPosition,
			"inset-auto mx-0 my-1 max-w-80 min-w-40 overflow-y-auto rounded-lg border border-border bg-card p-1 text-card-foreground shadow-md [position-area:block-end_span-inline-end] [position-try-fallbacks:flip-block] [position-visibility:anchors-visible]"
		)
		.children(
			h.div
				.key("list")
				.attrs({
					id: slot.listId,
					role: "listbox",
					"aria-label": listLabel[kind],
					"aria-describedby": hintId,
				})
				.children(
					suggestions.map((suggestion, index) =>
						h.div
							.key(suggestion.value)
							.class(
								"h-7 cursor-default truncate rounded-md px-2 font-mono text-[0.8125rem] leading-7 select-none hover:bg-muted/60 aria-selected:bg-accent",
								suggestion.kind === "+" && "text-(--priority-b)",
								suggestion.date !== undefined && "flex items-center justify-between gap-4"
							)
							.attrs({
								id: `${slot.listId}-${index}`,
								role: "option",
								"aria-selected": `${index === highlighted}`,
								"aria-label":
									suggestion.date === undefined
										? undefined
										: `${suggestion.label} ${suggestion.date}`,
							})
							.on(
								"mousedown",
								({ button }) =>
									button === 0
										? send(EditorAction.AcceptedSuggestion({ suggestion: suggestion.value }))
										: undefined,
								{ preventDefault: true }
							)
							.children(SuggestionContent(h, suggestion))
					)
				),
			hintId !== undefined && DateHint(h, hintId)
		);
};

const Actions = <M>(h: Html.H<M>, editor: EditorOptions<M>, submitLabel: string) => {
	const text = editor.draft?.text ?? "";
	return [
		h.button
			.key("submit")
			.class(primaryButton)
			.attrs({ type: "button", title: `${submitLabel} (Enter)` })
			.disabled(!editor.canSubmit || editor.saving || text.trim() === "")
			.on("click", editor.send(EditorAction.Submitted()))
			.children(
				editor.saving ? Icon(h, LoaderCircle, "size-3 animate-spin") : Icon(h, Check, "size-3"),
				submitLabel
			),
		h.button
			.key("discard")
			.class(iconButton, "size-7 text-muted-foreground")
			.attrs({ type: "button", "aria-label": "Discard draft", title: "Discard draft (Esc)" })
			.disabled(editor.saving)
			.on("click", editor.send(EditorAction.Discarded()))
			.children(Icon(h, X, "size-3.5")),
	];
};

const Feedback = <M>(h: Html.H<M>, error: string | null, id: string, hint: string | null) =>
	error !== null
		? h.p.class("text-xs text-destructive").attrs({ id, role: "alert" }).children(error)
		: hint !== null && h.p.class("truncate text-xs text-muted-foreground").children(hint);

const marker = "-m-1 flex size-6 shrink-0 items-center justify-center text-muted-foreground";

export const QuickAdd = <M>(
	h: Html.H<M>,
	editor: EditorOptions<M>,
	{ hint = `${modKey}N`, adds = [] }: { hint?: string; adds?: readonly string[] } = {}
) => {
	const { draft } = editor;
	const dirty = draft !== null && draft.text !== "";
	return h.div
		.key("quick-add")
		.class("shrink-0 border-b border-border")
		.children(
			h.div.class("flex h-10 items-center gap-2 px-3").children(
				h.span
					.class(marker)
					.children(
						editor.saving ? Icon(h, LoaderCircle, "size-4 animate-spin") : Icon(h, Plus, "size-4")
					),
				LineField(h, editor, quickAddSlot, "Add a Todo item")
					.class(field, "h-6 leading-6")
					.attr("placeholder", "Add a Todo item…"),
				TokenAnchor(h, editor, quickAddSlot),
				Suggestions(h, editor, quickAddSlot),
				adds.length > 0 &&
					h.span
						.key("adds")
						.class(
							"flex max-w-[40%] min-w-0 shrink-0 gap-2 font-mono text-xs text-muted-foreground"
						)
						.attr("title", `Enter also adds ${adds.join(" ")}`)
						.children(
							h.span.class("sr-only").children("Enter also adds"),
							adds.map((tag) =>
								h.span
									.key(tag)
									.class("min-w-0 truncate", tag.startsWith("+") && "text-(--priority-b)")
									.children(tag)
							)
						),
				dirty
					? Actions(h, editor, "Add")
					: h.kbd
							.key("shortcut")
							.class("font-sans text-xs text-muted-foreground")
							.attr("aria-hidden", "true")
							.children(hint)
			),
			draft?.error != null &&
				h.div
					.class("-mt-1 pr-3 pb-2 pl-11")
					.children(Feedback(h, draft.error, quickAddSlot.errorId, null))
		);
};

export const InlineEditor = <M>(h: Html.H<M>, editor: EditorOptions<M>, line: number) =>
	h.div
		.class("flex min-w-0 flex-1 flex-col justify-center gap-1 px-3 py-1.5")
		.children(
			h.div
				.class("flex min-w-0 items-center gap-2")
				.children(
					h.span.class(marker).children(Icon(h, Pencil, "size-3.5")),
					LineField(h, editor, inlineSlot, `Edit line ${line}`)
						.class(
							field,
							"h-7 rounded-md border border-input bg-background px-2 leading-[1.625rem] shadow-xs focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30"
						)
						.attr("data-inline-editor", ""),
					TokenAnchor(h, editor, inlineSlot),
					Suggestions(h, editor, inlineSlot),
					Actions(h, editor, "Save")
				),
			h.div
				.class("min-w-0 pl-8")
				.children(
					Feedback(
						h,
						editor.draft?.error ?? null,
						inlineSlot.errorId,
						`Line ${line} · Enter saves · Esc discards`
					)
				)
		);

export const PinnedEditor = <M>(h: Html.H<M>, editor: EditorOptions<M>, line: number) =>
	h.section
		.key("pinned-editor")
		.class("shrink-0 border-b border-border bg-muted/30 pt-1.5")
		.attr("aria-label", "Editing a hidden Todo item")
		.children(
			h.p
				.class("px-11 text-xs text-muted-foreground")
				.children("The current search or filters hide this Todo item. Your draft stays here."),
			InlineEditor(h, editor, line)
		);

export const DetachedDraft = <M>(h: Html.H<M>, editor: EditorOptions<M>) => {
	const { draft } = editor;
	if (draft === null || !draft.detached) return null;
	return h.section
		.key("detached-draft")
		.class("grid shrink-0 gap-2 border-b border-border bg-amber-500/5 px-3 py-2.5")
		.attr("aria-label", "Unsaved draft")
		.children(
			h.div.class("flex min-w-0 items-start gap-2").children(
				h.span
					.class("mt-0.5 text-amber-700 dark:text-amber-300")
					.children(Icon(h, TriangleAlert, "size-4")),
				h.div
					.class("grid min-w-0 flex-1 gap-0.5 text-xs")
					.attr("role", "alert")
					.children(
						h.p.class("font-medium").children(draft.error ?? "This draft can no longer be saved."),
						h.p
							.class("text-muted-foreground")
							.children(
								"Copy the text if you still need it, then discard the draft to return to the refreshed List."
							)
					),
				h.button
					.class(outlineButton)
					.attr("type", "button")
					.on("click", editor.send(EditorAction.Discarded()))
					.children("Discard draft")
			),
			h.textarea
				.class(
					field,
					"h-8 rounded-md border border-input bg-background px-2 leading-[1.875rem] text-foreground read-only:text-foreground dark:bg-input/30"
				)
				.attrs({
					rows: "1",
					wrap: "off",
					readonly: "",
					spellcheck: "false",
					"aria-label": "Unsaved draft text",
					"data-detached-draft": "",
				})
				.value(draft.text)
		);
};
