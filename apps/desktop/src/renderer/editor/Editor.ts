import { Html } from "effect/ui/html";
import { Check, LoaderCircle, Pencil, Plus, TriangleAlert, X } from "lucide";
import { iconButton, outlineButton, primaryButton } from "../reader/styles";
import { Icon } from "../shell/icon";
import { EditorAction, type EditorOptions } from "./state";

export const quickAddRef = Html.ref("QuickAdd", "textarea");
export const inlineRef = Html.ref("InlineEditor", "textarea");

export const INLINE_FIELD = "textarea[data-inline-editor]";
export const DETACHED_FIELD = "textarea[data-detached-draft]";
const QUICK_ADD_ERROR = "quick-add-error";
const INLINE_ERROR = "inline-editor-error";
const LINE_BREAK = /[\r\n]/;

export const modKey = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? "") ? "⌘" : "Ctrl+";

const lineBreakMessage = (text: string) => {
	const lines = text.split(/\r\n|\r|\n/).filter((line) => line.trim() !== "").length;
	return lines > 1
		? `The pasted text has ${lines} lines. Add or edit one Todo item at a time.`
		: "A Todo item is a single line. Paste or type it without a line break.";
};

const field =
	"min-w-0 flex-1 resize-none overflow-x-auto overflow-y-hidden bg-transparent font-mono text-[0.8125rem] whitespace-pre outline-none [scrollbar-width:none] placeholder:font-sans placeholder:text-sm placeholder:text-muted-foreground read-only:text-muted-foreground";

const LineField = <M>(
	h: Html.H<M>,
	editor: EditorOptions<M>,
	ref: typeof quickAddRef,
	label: string,
	errorId: string
) => {
	const { draft, send } = editor;
	const invalid = draft?.error != null;
	return h.textarea
		.ref(ref)
		.attrs({
			rows: "1",
			wrap: "off",
			spellcheck: "false",
			autocomplete: "off",
			autocapitalize: "off",
			"aria-label": label,
			"aria-invalid": `${invalid}`,
			"aria-describedby": invalid ? errorId : undefined,
			"aria-busy": `${editor.saving}`,
			readonly: editor.saving ? "" : undefined,
		})
		.value(draft?.text ?? "")
		.on("input", ({ value }) =>
			send(
				LINE_BREAK.test(value)
					? EditorAction.InvalidInput({ message: lineBreakMessage(value) })
					: EditorAction.ChangedText({ text: value })
			)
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
			({ key, composing }) =>
				composing
					? undefined
					: key === "Enter"
						? send(EditorAction.Submitted())
						: key === "Escape" && draft !== null
							? send(EditorAction.Discarded())
							: undefined,
			{ preventDefault: true }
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

export const QuickAdd = <M>(h: Html.H<M>, editor: EditorOptions<M>) => {
	const { draft } = editor;
	const dirty = draft !== null && draft.text !== "";
	return h.div
		.key("quick-add")
		.class("shrink-0 border-b border-border")
		.children(
			h.div
				.class("flex h-10 items-center gap-2 px-3")
				.children(
					h.span
						.class(marker)
						.children(
							editor.saving ? Icon(h, LoaderCircle, "size-4 animate-spin") : Icon(h, Plus, "size-4")
						),
					LineField(h, editor, quickAddRef, "Add a Todo item", QUICK_ADD_ERROR)
						.class(field, "h-6 leading-6")
						.attr("placeholder", "Add a Todo item…"),
					dirty
						? Actions(h, editor, "Add")
						: h.kbd
								.key("shortcut")
								.class("font-sans text-xs text-muted-foreground")
								.attr("aria-hidden", "true")
								.children(`${modKey}N`)
				),
			draft?.error != null &&
				h.div
					.class("-mt-1 pr-3 pb-2 pl-11")
					.children(Feedback(h, draft.error, QUICK_ADD_ERROR, null))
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
					LineField(h, editor, inlineRef, `Edit line ${line}`, INLINE_ERROR)
						.class(
							field,
							"h-7 rounded-md border border-input bg-background px-2 leading-[1.625rem] shadow-xs focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30"
						)
						.attr("data-inline-editor", ""),
					Actions(h, editor, "Save")
				),
			h.div
				.class("min-w-0 pl-8")
				.children(
					Feedback(
						h,
						editor.draft?.error ?? null,
						INLINE_ERROR,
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
