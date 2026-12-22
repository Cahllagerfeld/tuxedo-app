import { Schema } from "effect";
import { Component } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";

import { issue } from "./commands";
import { inlineRef, quickAddRef } from "./editor/Editor";
import { draftStatus, editing, focusAfterSettle, type Focus } from "./editor/transitions";
import { AppMessage, AppModel, GuardedIntent, leftLifecycleUi, settledUi } from "./model";
import {
	activeWorkspaceId,
	canManage,
	requestedSwitch,
	wentHome,
	type SessionCommand,
	type SessionState,
	type SessionStep,
} from "./session";
import { stay } from "./session/state";
import { updateWorkspace, WorkspaceAction } from "./shell/workspace";

export const AppDef = Html.component({
	name: "App",
	props: Schema.Struct({ today: Schema.String }),
	model: AppModel,
	message: AppMessage,
});

type Transition = (model: AppModel) => {
	readonly state: SessionState;
	readonly commands: readonly SessionCommand[];
	readonly focus?: Focus;
	readonly caret?: number;
};

const refOf = (focus: Focus) => (focus === "quickAdd" ? quickAddRef : inlineRef);

export const focusOn = (focus: Focus) => HtmlCommand.focus(refOf(focus), () => Component.noop);

const placeCaret = (focus: Focus, start: number) =>
	HtmlCommand.select(refOf(focus), () => Component.noop, { start });

export const session = (
	transition: Transition,
	ui: (previous: AppModel, next: AppModel) => AppModel = (_, next) => next
) =>
	AppDef.update(($) => {
		const { state, commands, focus, caret } = transition($.model);
		const next = settledUi($.model, ui($.model, { ...$.model, ...state }));
		const refocus = focus ?? focusAfterSettle($.model, next);
		return $.set(next).run(
			...commands.map(issue),
			...(refocus === undefined ? [] : [focusOn(refocus)]),
			...(refocus === undefined || caret === undefined ? [] : [placeCaret(refocus, caret)])
		);
	});

export const write = (transition: (state: SessionState) => SessionStep) =>
	session((model) => (editing(model.draft) ? stay(model) : transition(model)));

const goHome = session(wentHome, (_, next) => leftLifecycleUi(next));

export const switchTo = (workspaceId: string) =>
	session(
		(state) => requestedSwitch(state, workspaceId),
		(_, next) => (activeWorkspaceId(next.shown) === workspaceId ? leftLifecycleUi(next) : next)
	);

const changeWorkspace = (action: WorkspaceAction) =>
	AppDef.update(($) => $.evolve({ workspace: (workspace) => updateWorkspace(workspace, action) }));

export const proceed = (intent: GuardedIntent) =>
	GuardedIntent.match(intent, {
		Home: () => goHome,
		Switch: ({ workspaceId }) => switchTo(workspaceId),
		Create: () => changeWorkspace(WorkspaceAction.StartedCreation()),
		Remove: ({ workspaceId }) => changeWorkspace(WorkspaceAction.RequestedRemoval({ workspaceId })),
	});

/** A Switch is refused while the session is busy, so discarding first would lose the draft for nothing. */
export const canProceed = (model: AppModel, intent: GuardedIntent) =>
	intent._tag !== "Switch" ||
	canManage(model) ||
	activeWorkspaceId(model.shown) === intent.workspaceId;

export const guarded = (intent: GuardedIntent) =>
	AppDef.update(($) => {
		switch (draftStatus($.model.draft)) {
			case "saving":
				return $.model;
			case "dirty":
				return { ...leftLifecycleUi($.model), guard: intent };
			case "clean":
				return $.combine(proceed(intent));
		}
	});

export function guardedWorkspaceAction(model: AppModel, action: WorkspaceAction) {
	if (action._tag === "StartedCreation") return guarded(GuardedIntent.Create());
	if (action._tag === "RequestedRemoval" && action.workspaceId === activeWorkspaceId(model.shown))
		return guarded(GuardedIntent.Remove({ workspaceId: action.workspaceId }));
	return changeWorkspace(action);
}
