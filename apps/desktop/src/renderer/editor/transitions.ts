import {
	appendTodoLineRequestSchema,
	createWorkspaceRequestSchema,
	editTodoLineRequestSchema,
	scheduleTodoLineRequestSchema,
	type ConfirmedSession,
	type DesktopRequest,
	type DesktopResponse,
} from "@tuxedo/contracts";

import { projectReader } from "../reader/projection";
import {
	type ItemTarget,
	missingTokens,
	placeLabel,
	type ReaderState,
	sameTarget,
	type ScheduleField,
	targetOf,
} from "../reader/state";
import { requestedBulkCompletion, requestedDeletion, requestedReorder } from "../session/items";
import { currentReady } from "../session/requests";
import {
	canManage,
	canWrite,
	identityOf,
	isReady,
	isStarting,
	stay,
	submit,
	type LineWrite,
	type SessionCommand,
	type SessionState,
	type SessionStep,
	type Submission,
} from "../session/state";
import { isDeferred, isInToday } from "../todoMetadata";
import { applySuggestion, inUnfinishedDate, suggestions, tokenStart } from "./autocomplete";
import { EditorAction, type Completion, type Draft, type DraftSource } from "./state";

/** All that typing in a field needs. The Quick add panel has no List around its field. */
export type DraftModel = Pick<SessionState, "shown"> & {
	readonly draft: Draft | null;
	readonly today: string;
};

export type EditorModel = SessionState & DraftModel & { readonly reader: ReaderState };

export type Focus = "quickAdd" | "inline";

type DraftStep<S extends DraftModel> = {
	readonly state: S;
	readonly focus?: Focus;
	readonly caret?: number;
};

export type EditorStep<S extends EditorModel> = DraftStep<S> & {
	readonly commands: readonly SessionCommand[];
};

const MOVED =
	"The Todo file changed while you were editing. Copy your text, then edit the refreshed line.";
const CLOSED = "This Todo file is no longer open. Copy your text before discarding it.";
const UNCERTAIN =
	"Tuxedo could not confirm whether this was saved. Check the List before saving it again.";
const BUSY = "Save or discard the current draft first.";

export function sourceOf(shown: ConfirmedSession | null): DraftSource | null {
	if (shown !== null && isStarting(shown))
		return { scope: shown.scope, revision: shown.revision, workspaceId: null, path: null };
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

export const editing = (draft: Draft | null): draft is Draft & { readonly target: ItemTarget } =>
	draft !== null && draft.target !== null && !draft.detached;

export const focusOf = (draft: Draft | null): Focus | undefined =>
	draft === null || draft.detached ? undefined : draft.target === null ? "quickAdd" : "inline";

const newDraft = (
	source: DraftSource,
	target: ItemTarget | null,
	text: string,
	error: string | null = null
): Draft => ({
	target,
	text,
	error,
	detached: false,
	source,
	submitted: null,
	completion: null,
	scroll: 0,
});

export function draftStatus(draft: Draft | null): "clean" | "dirty" | "saving" {
	if (saving(draft)) return "saving";
	return draft !== null && (draft.detached || changed(draft)) ? "dirty" : "clean";
}

export const canSubmit = (state: EditorModel) =>
	state.draft !== null &&
	!state.draft.detached &&
	!saving(state.draft) &&
	canManage(state) &&
	!state.location?.loading &&
	sourceOf(state.shown) !== null &&
	reconcileDraft(state.draft, state.shown) === state.draft;

const detach = (draft: Draft, error: string): Draft | null =>
	changed(draft) ? { ...draft, detached: true, submitted: null, error, completion: null } : null;

export function reconcileDraft(draft: Draft | null, shown: ConfirmedSession | null): Draft | null {
	if (draft === null || draft.detached || draft.submitted !== null) return draft;
	const source = sourceOf(shown);
	if (source === null || !sameFile(source, draft.source)) return detach(draft, CLOSED);
	if (source.revision === draft.source.revision) return draft;
	return draft.target === null ? { ...draft, source } : detach(draft, MOVED);
}

/** Whether every line kept its place and none of the lines added below repeats the edited one. */
function onlyAppended(
	previous: ConfirmedSession | null,
	shown: ConfirmedSession | null,
	target: ItemTarget
): boolean {
	if (!isReady(previous) || !isReady(shown)) return false;
	const before = previous.session.todo_file.items;
	const after = shown.session.todo_file.items;
	return (
		before.every((item, index) => {
			const kept = after[index];
			return kept?.line_number === item.line_number && kept.raw === item.raw;
		}) && after.slice(before.length).every(({ raw }) => raw !== target.raw)
	);
}

/**
 * Moves a draft to a newer revision that left its Todo file alone, such as a renamed Workspace, or
 * only appended to it, such as an item from the Quick add panel.
 */
export function rebaseDraft(
	draft: Draft | null,
	previous: ConfirmedSession | null,
	shown: ConfirmedSession | null
): Draft | null {
	const source = sourceOf(shown);
	return editing(draft) &&
		draft.submitted === null &&
		source !== null &&
		source.revision !== draft.source.revision &&
		previous?.revision === draft.source.revision &&
		sameFile(source, draft.source) &&
		onlyAppended(previous, shown, draft.target)
		? { ...draft, source }
		: draft;
}

function hiddenNoticeOf(model: EditorModel): string | null {
	if (!isReady(model.shown)) return null;
	const added = model.shown.session.todo_file.items.at(-1);
	if (added === undefined) return null;
	const reader = projectReader(model.shown.session, model.today, model.reader);
	if (reader.visible.includes(added)) return null;
	if (reader.filters.status === "today" && !isInToday(added, model.today))
		return `Added to ${reader.fileName}. It is not in Today.`;
	if (!reader.showDeferred && isDeferred(added, model.today))
		return `Added to ${reader.fileName}. It is deferred, so turn on Show deferred to see it.`;
	return reader.narrowed
		? `Added to ${reader.fileName}. The current filters hide it.`
		: `Added to ${reader.fileName}. It is not in ${placeLabel(model.reader.place) ?? "this view"}.`;
}

/** Where a new item went stops being true once the List changes. Any other notice stays. */
export const noticeAfter = (model: EditorModel, reader: ReaderState) =>
	reader.filters !== model.reader.filters && model.notice === model.hiddenNotice
		? null
		: model.notice;

/** The first Todo item creates its Todo file and Workspace in the same request. */
type DraftWrite = LineWrite | "createWorkspace";

export function settleDraft<S extends EditorModel>(
	model: S,
	id: number,
	reply: DesktopResponse<DraftWrite> | undefined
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
		!(draft.source.path === null || sameFile(source, draft.source)) ||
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
	const hiddenNotice = draft.target === null ? hiddenNoticeOf(next) : null;
	return hiddenNotice === null ? next : { ...next, notice: hiddenNotice, hiddenNotice };
}

export const focusAfterSettle = (previous: EditorModel, next: EditorModel): Focus | undefined =>
	(previous.draft?.target === null && previous.draft.submitted !== null && next.draft === null) ||
	(isStarting(next.shown) && !isStarting(previous.shown))
		? "quickAdd"
		: undefined;

const unchanged = <S extends DraftModel>(state: S): DraftStep<S> & { readonly commands: [] } => ({
	state,
	commands: [],
});

const withDraft = <S extends DraftModel>(state: S, draft: Draft | null, focus?: Focus) => ({
	state: { ...state, draft },
	commands: [],
	...(focus === undefined ? {} : { focus }),
});

const withSession = <S extends EditorModel>(state: S, step: SessionStep): EditorStep<S> => ({
	state: { ...state, ...step.state },
	commands: step.commands,
});

function refused<S extends EditorModel>(state: S, draft: Draft): EditorStep<S> {
	const focus = focusOf(draft);
	return {
		state: { ...state, notice: BUSY },
		commands: [],
		...(focus === undefined ? {} : { focus }),
	};
}

function changedText<S extends DraftModel>(
	state: S,
	text: string,
	caret: number | null
): DraftStep<S> {
	const { draft } = state;
	const completion = caret === null ? null : { caret, highlighted: 0, chosen: false };
	if (draft === null) {
		const source = sourceOf(state.shown);
		return source === null || text === ""
			? unchanged(state)
			: withDraft(state, { ...newDraft(source, null, text), completion });
	}
	if (draft.detached || saving(draft)) return unchanged(state);
	return withDraft(
		state,
		draft.target === null && text === "" ? null : { ...draft, text, error: null, completion }
	);
}

const completing = (draft: Draft | null): draft is Draft & { readonly completion: Completion } =>
	draft !== null && !draft.detached && !saving(draft) && draft.completion !== null;

const withCompletion = <S extends DraftModel>(
	state: S,
	draft: Draft,
	completion: Completion | null
) => withDraft(state, { ...draft, completion });

export function completionOf(state: DraftModel) {
	const { draft } = state;
	if (!completing(draft))
		return {
			completing: false,
			suggestions: [],
			highlighted: 0,
			enterAccepts: false,
			tokenStart: 0,
		};
	const items = isReady(state.shown) ? state.shown.session.todo_file.items : [];
	const { caret, chosen } = draft.completion;
	const found = suggestions(items, state.today, draft.text, caret);
	return {
		completing: true,
		suggestions: found,
		highlighted: Math.max(0, Math.min(draft.completion.highlighted, found.length - 1)),
		// A partial date is never worth saving, but a partial Project or Context may be a new one.
		enterAccepts: found.length > 0 && (chosen || inUnfinishedDate(draft.text, caret)),
		tokenStart: tokenStart(draft.text, caret) ?? 0,
	};
}

function acceptedSuggestion<S extends DraftModel>(state: S, suggestion: string): DraftStep<S> {
	const { draft } = state;
	if (!completing(draft)) return unchanged(state);
	const { text, caret } = applySuggestion(draft.text, draft.completion.caret, suggestion);
	const focus = draft.target === null ? "quickAdd" : "inline";
	return { ...withDraft(state, { ...draft, text, error: null, completion: null }, focus), caret };
}

function startedEdit<S extends EditorModel>(state: S, target: ItemTarget): EditorStep<S> {
	const { draft } = state;
	if (editing(draft) && sameTarget(draft.target, target)) return withDraft(state, draft, "inline");
	if (draft !== null && draftStatus(draft) !== "clean") return refused(state, draft);
	const source = sourceOf(state.shown);
	const item = isReady(state.shown)
		? state.shown.session.todo_file.items.find((item) => sameTarget(targetOf(item), target))
		: undefined;
	if (!canWrite(state) || source === null || item === undefined) return unchanged(state);
	return withDraft(state, newDraft(source, target, target.raw), "inline");
}

type Parsed<K extends DraftWrite> =
	| { readonly success: true; readonly data: DesktopRequest<K> }
	| {
			readonly success: false;
			readonly error: { readonly issues: ReadonlyArray<{ readonly message: string }> };
	  };

function lineWrite<K extends DraftWrite>(state: SessionState, kind: K, parsed: Parsed<K>) {
	if (!parsed.success) return parsed.error.issues[0]?.message ?? "Enter a valid Todo item.";
	return submit(state, { kind, request: parsed.data } as Submission<K>);
}

function withMissingTokens(text: string, { reader, today }: EditorModel) {
	const tokens = text.trim() === "" ? [] : missingTokens(reader.filters, text, today);
	return tokens.length === 0 ? text : `${text.trimEnd()} ${tokens.join(" ")}`;
}

const submittedDraft = <S extends EditorModel>(
	state: S,
	draft: Draft,
	step: SessionStep | string
): EditorStep<S> =>
	typeof step === "string"
		? withDraft(state, { ...draft, error: step, completion: null })
		: {
				state: {
					...state,
					...step.state,
					draft: { ...draft, error: null, submitted: step.state.issued, completion: null },
				},
				commands: step.commands,
			};

function submittedFirstItem<S extends EditorModel>(state: S): EditorStep<S> {
	const { draft, location } = state;
	if (draft === null || draft.detached || saving(draft) || !canManage(state) || location?.loading)
		return unchanged(state);
	if (!location?.file)
		return submittedDraft(state, draft, "Choose where to save your Todo file first.");
	return submittedDraft(
		state,
		draft,
		lineWrite(
			state,
			"createWorkspace",
			createWorkspaceRequestSchema.safeParse({ ...location.file, firstLine: draft.text })
		)
	);
}

function submitted<S extends EditorModel>(state: S): EditorStep<S> {
	if (isStarting(state.shown)) return submittedFirstItem(state);
	const { draft } = state;
	const identity = identityOf(state.shown);
	if (draft === null || draft.detached || saving(draft) || !canWrite(state) || identity === null)
		return unchanged(state);
	const reconciled = reconcileDraft(draft, state.shown);
	if (reconciled !== draft) return withDraft(state, reconciled);
	const { target, text } = draft;
	if (target !== null && text === target.raw) return withDraft(state, null);
	const step =
		target === null
			? lineWrite(
					state,
					"appendTodoLine",
					appendTodoLineRequestSchema.safeParse({
						...identity,
						raw: withMissingTokens(text, state),
					})
				)
			: lineWrite(
					state,
					"editTodoLine",
					editTodoLineRequestSchema.safeParse({
						...identity,
						lineNumber: target.line,
						expectedRaw: target.raw,
						raw: text,
					})
				);
	return submittedDraft(state, draft, step);
}

function selectedTargets(state: EditorModel): readonly ItemTarget[] {
	if (!isReady(state.shown)) return [];
	return projectReader(state.shown.session, state.today, state.reader).selected.map(targetOf);
}

function moved(state: EditorModel, target: ItemTarget, direction: "up" | "down"): SessionStep {
	if (!isReady(state.shown)) return stay(state);
	const reader = projectReader(state.shown.session, state.today, state.reader);
	const index = reader.visible.findIndex((item) => sameTarget(targetOf(item), target));
	const neighbor = reader.visible[direction === "up" ? index - 1 : index + 1];
	if (reader.order !== "file" || index < 0 || neighbor === undefined) return stay(state);
	const other = targetOf(neighbor);
	const order = direction === "up" ? [target, other] : [other, target];
	return requestedReorder(state, identityOf(state.shown), order);
}

// Sets or clears one displayed open item's `due:` or `t:` through the checked raw-line edit.
// The backend derives the Raw line and rejects changes beyond that field.
function scheduled(
	state: EditorModel,
	target: ItemTarget,
	field: ScheduleField,
	date: string | null
): SessionStep {
	const current = currentReady(state, identityOf(state.shown));
	const item = current?.shown.session.todo_file.items.find((item) =>
		sameTarget(targetOf(item), target)
	);
	if (!current || !item || item.completed || item.metadata[field] === (date ?? undefined))
		return stay(state);
	const parsed = scheduleTodoLineRequestSchema.safeParse({
		...current.identity,
		lineNumber: item.line_number,
		expectedRaw: item.raw,
		schedule: { field, date },
	});
	return parsed.success
		? submit(state, { kind: "editTodoLine", request: parsed.data })
		: stay(state);
}

export function pressedQuickAdd<S extends EditorModel>(state: S): EditorStep<S> {
	const { draft } = state;
	if (draft === null || (editing(draft) && draftStatus(draft) === "clean"))
		return withDraft(state, null, "quickAdd");
	const focus = focusOf(draft);
	return focus === undefined ? refused(state, draft) : withDraft(state, draft, focus);
}

type DraftAction = Extract<
	EditorAction,
	{
		readonly _tag:
			| "ChangedText"
			| "MovedCaret"
			| "Scrolled"
			| "HighlightedSuggestion"
			| "AcceptedSuggestion"
			| "DismissedSuggestions"
			| "InvalidInput";
	}
>;

/** Typing, caret and suggestion changes, which touch only the draft. */
export function changedDraft<S extends DraftModel>(state: S, action: DraftAction): DraftStep<S> {
	const { draft } = state;
	switch (action._tag) {
		case "ChangedText":
			return changedText(state, action.text, action.caret);
		case "MovedCaret":
			return completing(draft) && action.caret !== draft.completion.caret
				? withCompletion(state, draft, null)
				: unchanged(state);
		case "Scrolled":
			return draft !== null && draft.scroll !== action.left
				? withDraft(state, { ...draft, scroll: action.left })
				: unchanged(state);
		case "HighlightedSuggestion":
			return completing(draft)
				? withCompletion(state, draft, {
						...draft.completion,
						highlighted: action.index,
						chosen: true,
					})
				: unchanged(state);
		case "AcceptedSuggestion":
			return acceptedSuggestion(state, action.suggestion);
		case "DismissedSuggestions":
			return completing(draft) ? withCompletion(state, draft, null) : unchanged(state);
		case "InvalidInput": {
			if (saving(draft)) return unchanged(state);
			if (draft !== null) return withDraft(state, { ...draft, error: action.message });
			const source = sourceOf(state.shown);
			return source === null
				? unchanged(state)
				: withDraft(state, newDraft(source, null, "", action.message));
		}
	}
}

export function changedEditor<S extends EditorModel>(
	state: S,
	action: EditorAction
): EditorStep<S> {
	const { draft } = state;
	const identity = identityOf(state.shown);
	const write = (step: () => SessionStep) =>
		editing(draft) ? unchanged(state) : withSession(state, step());
	const typed = (action: DraftAction): EditorStep<S> => ({
		...changedDraft(state, action),
		commands: [],
	});
	return EditorAction.match(action, {
		ChangedText: typed,
		MovedCaret: typed,
		Scrolled: typed,
		HighlightedSuggestion: typed,
		AcceptedSuggestion: typed,
		DismissedSuggestions: typed,
		InvalidInput: typed,
		StartedEdit: ({ target }) => startedEdit(state, target),
		Submitted: () => submitted(state),
		Discarded: () => (saving(draft) ? unchanged(state) : withDraft(state, null)),
		Deleted: ({ target }) => write(() => requestedDeletion(state, identity, [target])),
		DeletedSelection: () => write(() => requestedDeletion(state, identity, selectedTargets(state))),
		SetSelectionCompletion: ({ completed }) =>
			write(() => requestedBulkCompletion(state, identity, selectedTargets(state), completed)),
		Moved: ({ target, direction }) => write(() => moved(state, target, direction)),
		Scheduled: ({ target, field, date }) => {
			// The picker closes whether or not anything is written.
			const step = write(() => scheduled(state, target, field, date));
			const reader = { ...step.state.reader, scheduling: null };
			return { ...step, state: { ...step.state, reader } };
		},
	});
}
