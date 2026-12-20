import {
	appendTodoLineRequestSchema,
	editTodoLineRequestSchema,
	type ConfirmedSession,
	type DesktopResponse,
} from "@tuxedo/contracts";
import type { TodoItem } from "@tuxedo/contracts/todo";
import { isDeferred } from "#lib/modules/todo/domain/todo-threshold.ts";
import { projectReader } from "../reader/projection";
import { sameTarget, targetOf, type ItemTarget, type ReaderState } from "../reader/state";
import { requestedBulkCompletion, requestedDeletion, requestedReorder } from "../session/items";
import {
	canWrite,
	identityOf,
	isReady,
	submit,
	type LineWrite,
	type SessionCommand,
	type SessionState,
	type SessionStep,
} from "../session/state";
import { EditorAction, type Draft, type DraftSource } from "./state";

export type EditorModel = SessionState & {
	readonly draft: Draft | null;
	readonly reader: ReaderState;
	readonly today: string;
};

export type Focus = "quickAdd" | "inline";

export type EditorStep<S extends EditorModel> = {
	readonly state: S;
	readonly commands: readonly SessionCommand[];
	readonly focus?: Focus;
};

const MOVED =
	"The Todo file changed while you were editing. Copy your text, then edit the refreshed line.";
const CLOSED = "This Todo file is no longer open. Copy your text before discarding it.";
const UNCERTAIN =
	"Tuxedo could not confirm whether this was saved. Check the List before saving it again.";
const BUSY = "Save or discard the current draft first.";

export function sourceOf(shown: ConfirmedSession | null): DraftSource | null {
	const identity = identityOf(shown);
	return identity !== null && isReady(shown)
		? { ...identity, path: shown.session.todo_file.path }
		: null;
}

const sameFile = (a: DraftSource, b: DraftSource) =>
	a.scope === b.scope && a.workspaceId === b.workspaceId && a.path === b.path;

const changed = (draft: Draft) =>
	draft.target === null ? draft.text !== "" : draft.text !== draft.target.raw;

const saving = (draft: Draft | null) => draft !== null && draft.submitted !== null;

/** An attached inline edit owns its revision, so every other Todo-file write would strand it. */
export const editing = (draft: Draft | null) =>
	draft !== null && draft.target !== null && !draft.detached;

export function draftStatus(draft: Draft | null): "clean" | "dirty" | "saving" {
	if (saving(draft)) return "saving";
	return draft !== null && (draft.detached || changed(draft)) ? "dirty" : "clean";
}

export const canSubmit = (state: EditorModel) =>
	state.draft !== null &&
	!state.draft.detached &&
	!saving(state.draft) &&
	canWrite(state) &&
	reconcileDraft(state.draft, state.shown) === state.draft;

const detach = (draft: Draft, error: string): Draft | null =>
	changed(draft) ? { ...draft, detached: true, submitted: null, error } : null;

/** Quick add follows its own file; an inline edit never moves to a new revision. */
export function reconcileDraft(draft: Draft | null, shown: ConfirmedSession | null): Draft | null {
	if (draft === null || draft.detached || draft.submitted !== null) return draft;
	const source = sourceOf(shown);
	if (source === null || !sameFile(source, draft.source)) return detach(draft, CLOSED);
	if (source.revision === draft.source.revision) return draft;
	return draft.target === null ? { ...draft, source } : detach(draft, MOVED);
}

const lastItem = (items: readonly TodoItem[]) =>
	items.reduce<TodoItem | undefined>(
		(last, item) => (last === undefined || item.line_number > last.line_number ? item : last),
		undefined
	);

function hiddenNotice(model: EditorModel): string | null {
	if (!isReady(model.shown)) return null;
	const added = lastItem(model.shown.session.todo_file.items);
	if (added === undefined) return null;
	const reader = projectReader(model.shown.session, model.today, model.reader);
	if (reader.visible.includes(added)) return null;
	return !reader.showDeferred && isDeferred(added, model.today)
		? `Added to ${reader.fileName}. It is deferred, so turn on Show deferred to see it.`
		: `Added to ${reader.fileName}. The current filters hide it.`;
}

/** Runs after the session settled operation `id`; a missing reply means the outcome is unknown. */
export function settleDraft<S extends EditorModel>(
	model: S,
	id: number,
	reply: DesktopResponse<LineWrite> | undefined
): S {
	const { draft } = model;
	if (draft === null || draft.submitted !== id) return model;
	const attached = { ...draft, submitted: null };
	if (reply?.status === "rejected")
		return { ...model, draft: { ...attached, error: reply.message }, notice: null };
	const source = sourceOf(model.shown);
	if (
		reply === undefined ||
		source === null ||
		!sameFile(source, draft.source) ||
		source.revision !== reply.confirmed.revision
	)
		return { ...model, draft: detach(attached, UNCERTAIN) };
	if (reply.status === "conflict")
		return {
			...model,
			notice: null,
			draft:
				draft.target === null
					? { ...attached, source, error: reply.message }
					: detach(attached, reply.message),
		};
	const next = { ...model, draft: null };
	return draft.target === null ? { ...next, notice: hiddenNotice(next) ?? model.notice } : next;
}

export const focusAfterSettle = (previous: EditorModel, next: EditorModel): Focus | undefined =>
	previous.draft?.target === null && previous.draft.submitted !== null && next.draft === null
		? "quickAdd"
		: undefined;

const unchanged = <S extends EditorModel>(state: S): EditorStep<S> => ({ state, commands: [] });

const withDraft = <S extends EditorModel>(state: S, draft: Draft | null, focus?: Focus) => ({
	state: { ...state, draft },
	commands: [],
	...(focus === undefined ? {} : { focus }),
});

const withSession = <S extends EditorModel>(state: S, step: SessionStep): EditorStep<S> => ({
	state: { ...state, ...step.state },
	commands: step.commands,
});

function changedText<S extends EditorModel>(state: S, text: string): EditorStep<S> {
	const { draft } = state;
	if (draft === null) {
		const source = sourceOf(state.shown);
		return source === null || text === ""
			? unchanged(state)
			: withDraft(state, {
					target: null,
					text,
					error: null,
					detached: false,
					source,
					submitted: null,
				});
	}
	if (draft.detached || saving(draft)) return unchanged(state);
	return withDraft(
		state,
		draft.target === null && text === "" ? null : { ...draft, text, error: null }
	);
}

function startedEdit<S extends EditorModel>(state: S, target: ItemTarget): EditorStep<S> {
	const { draft } = state;
	if (draft !== null && editing(draft) && sameTarget(draft.target!, target))
		return withDraft(state, draft, "inline");
	if (draft !== null && (saving(draft) || draftStatus(draft) === "dirty"))
		return {
			state: { ...state, notice: BUSY },
			commands: [],
			...(draft.detached ? {} : { focus: draft.target === null ? "quickAdd" : "inline" }),
		};
	const source = sourceOf(state.shown);
	const item = isReady(state.shown)
		? state.shown.session.todo_file.items.find((item) => sameTarget(targetOf(item), target))
		: undefined;
	if (!canWrite(state) || source === null || item === undefined) return unchanged(state);
	return withDraft(
		state,
		{ target, text: target.raw, error: null, detached: false, source, submitted: null },
		"inline"
	);
}

const issueMessage = (issues: ReadonlyArray<{ readonly message: string }>) =>
	issues[0]?.message ?? "Enter a valid Todo item.";

function submitted<S extends EditorModel>(state: S): EditorStep<S> {
	const { draft } = state;
	const identity = identityOf(state.shown);
	if (draft === null || draft.detached || saving(draft) || !canWrite(state) || identity === null)
		return unchanged(state);
	const reconciled = reconcileDraft(draft, state.shown);
	if (reconciled !== draft) return withDraft(state, reconciled);
	const { target, text } = draft;
	if (target !== null && text === target.raw) return withDraft(state, null);
	const parsed =
		target === null
			? appendTodoLineRequestSchema.safeParse({ ...identity, raw: text })
			: editTodoLineRequestSchema.safeParse({
					...identity,
					lineNumber: target.line,
					expectedRaw: target.raw,
					raw: text,
				});
	if (!parsed.success)
		return withDraft(state, { ...draft, error: issueMessage(parsed.error.issues) });
	const step =
		target === null
			? submit(state, { kind: "appendTodoLine", request: { ...identity, raw: text } })
			: submit(state, {
					kind: "editTodoLine",
					request: { ...identity, lineNumber: target.line, expectedRaw: target.raw, raw: text },
				});
	return {
		state: {
			...state,
			...step.state,
			draft: { ...draft, error: null, submitted: step.state.issued },
		},
		commands: step.commands,
	};
}

function selectedTargets(state: EditorModel): readonly ItemTarget[] {
	if (!isReady(state.shown)) return [];
	return projectReader(state.shown.session, state.today, state.reader).selected.map(targetOf);
}

function moved<S extends EditorModel>(
	state: S,
	target: ItemTarget,
	direction: "up" | "down"
): EditorStep<S> {
	if (!isReady(state.shown)) return unchanged(state);
	const reader = projectReader(state.shown.session, state.today, state.reader);
	const index = reader.visible.findIndex((item) => sameTarget(targetOf(item), target));
	const neighbor = reader.visible[direction === "up" ? index - 1 : index + 1];
	if (reader.sortOrder !== "file" || index < 0 || neighbor === undefined) return unchanged(state);
	const other = targetOf(neighbor);
	const identity = identityOf(state.shown);
	return withSession(
		state,
		requestedReorder(state, identity, direction === "up" ? [target, other] : [other, target])
	);
}

/** Pressing ⌘N: an unchanged inline edit yields to Quick add; any other draft keeps focus. */
export function pressedQuickAdd<S extends EditorModel>(state: S): EditorStep<S> {
	const { draft } = state;
	if (draft === null || (draft.target === null && !draft.detached))
		return withDraft(state, draft, "quickAdd");
	if (draft.detached) return { state: { ...state, notice: BUSY }, commands: [] };
	return draftStatus(draft) === "clean"
		? withDraft(state, null, "quickAdd")
		: withDraft(state, draft, "inline");
}

export function changedEditor<S extends EditorModel>(
	state: S,
	action: EditorAction
): EditorStep<S> {
	const { draft } = state;
	const identity = identityOf(state.shown);
	const writable = !editing(draft) && !saving(draft);
	return EditorAction.match(action, {
		ChangedText: ({ text }) => changedText(state, text),
		StartedEdit: ({ target }) => startedEdit(state, target),
		Submitted: () => submitted(state),
		Discarded: () => (saving(draft) ? unchanged(state) : withDraft(state, null)),
		InvalidInput: ({ message }) => {
			if (saving(draft)) return unchanged(state);
			if (draft !== null) return withDraft(state, { ...draft, error: message });
			const source = sourceOf(state.shown);
			return source === null
				? unchanged(state)
				: withDraft(state, {
						target: null,
						text: "",
						error: message,
						detached: false,
						source,
						submitted: null,
					});
		},
		Deleted: ({ target }) =>
			writable
				? withSession(state, requestedDeletion(state, identity, [target]))
				: unchanged(state),
		DeletedSelection: () =>
			writable
				? withSession(state, requestedDeletion(state, identity, selectedTargets(state)))
				: unchanged(state),
		SetSelectionCompletion: ({ completed }) =>
			writable
				? withSession(
						state,
						requestedBulkCompletion(state, identity, selectedTargets(state), completed)
					)
				: unchanged(state),
		Moved: ({ target, direction }) =>
			writable ? moved(state, target, direction) : unchanged(state),
	});
}
