import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import { WorkspaceCreationRequest } from "@tuxedo/contracts";

export const WorkspaceColor = WorkspaceCreationRequest.fields.color;
export type WorkspaceColor = typeof WorkspaceColor.Type;

export const SwitcherPlace = Schema.Literals(["sidebar", "header"]);
export type SwitcherPlace = typeof SwitcherPlace.Type;

export const WorkspaceForm = Schema.Struct({
	name: Schema.String,
	color: WorkspaceColor,
	todoPath: Schema.String,
	creationToken: Schema.optional(Schema.String),
	submitted: Schema.Boolean,
	error: Schema.NullOr(Schema.String),
});
export type WorkspaceForm = typeof WorkspaceForm.Type;

export const WorkspaceRemoval = Schema.Struct({
	workspaceId: Schema.String,
	error: Schema.NullOr(Schema.String),
});

export const WorkspaceState = Schema.Struct({
	menu: Schema.NullOr(SwitcherPlace),
	options: Schema.NullOr(Schema.String),
	form: Schema.NullOr(WorkspaceForm),
	removal: Schema.NullOr(WorkspaceRemoval),
});
export type WorkspaceState = typeof WorkspaceState.Type;

export const WorkspaceAction = UiSchema.TaggedEnum({
	OpenedMenu: { place: SwitcherPlace },
	ClosedMenu: {},
	OpenedOptions: { workspaceId: Schema.String },
	ClosedOptions: {},
	StartedCreation: {},
	ClosedCreation: {},
	EditedName: { name: Schema.String },
	PickedColor: { color: WorkspaceColor },
	SubmittedInvalid: {},
	RequestedRemoval: { workspaceId: Schema.String },
	ClosedRemoval: {},
	Failed: { message: Schema.String },
});
export type WorkspaceAction = typeof WorkspaceAction.Type;

export const initialWorkspace: WorkspaceState = {
	menu: null,
	options: null,
	form: null,
	removal: null,
};

const emptyForm: WorkspaceForm = {
	name: "",
	color: "blue",
	todoPath: "",
	submitted: false,
	error: null,
};

const editForm = (state: WorkspaceState, edit: Partial<WorkspaceForm>): WorkspaceState =>
	state.form === null ? state : { ...state, form: { ...state.form, ...edit, error: null } };

export function updateWorkspace(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
	switch (action._tag) {
		case "OpenedMenu":
			return { ...state, menu: action.place, options: null };
		case "ClosedMenu":
			return { ...state, menu: null, options: null };
		case "OpenedOptions":
			return { ...state, options: action.workspaceId };
		case "ClosedOptions":
			return { ...state, options: null };
		case "StartedCreation":
			return { ...initialWorkspace, form: emptyForm };
		case "ClosedCreation":
			return { ...state, form: null };
		case "EditedName":
			return editForm(state, { name: action.name });
		case "PickedColor":
			return editForm(state, { color: action.color });
		case "SubmittedInvalid":
			return editForm(state, { submitted: true });
		case "RequestedRemoval":
			return { ...initialWorkspace, removal: { workspaceId: action.workspaceId, error: null } };
		case "ClosedRemoval":
			return { ...state, removal: null };
		case "Failed":
			if (state.form !== null) return { ...state, form: { ...state.form, error: action.message } };
			if (state.removal !== null)
				return { ...state, removal: { ...state.removal, error: action.message } };
			return state;
	}
}

export function pickedFile(
	state: WorkspaceState,
	choice: { readonly todoPath: string; readonly creationToken?: string }
): WorkspaceState {
	if (state.form === null) return state;
	const { creationToken: _, ...form } = state.form;
	return {
		...state,
		form: {
			...form,
			todoPath: choice.todoPath,
			...(choice.creationToken === undefined ? {} : { creationToken: choice.creationToken }),
			error: null,
		},
	};
}

export const workspaceModal = (state: WorkspaceState): boolean =>
	state.menu !== null || state.options !== null || state.form !== null || state.removal !== null;
