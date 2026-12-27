import { createHash } from "node:crypto";
import { basename, dirname, join } from "node:path";

import { Effect } from "effect";
import { FileSystem } from "effect/FileSystem";
import type { PlatformError } from "effect/PlatformError";

import {
	catalogueSchema,
	createWorkspaceRequestSchema,
	switchWorkspaceRequestSchema,
	deleteWorkspaceRequestSchema,
	editWorkspaceRequestSchema,
	locateTodoFileRequestSchema,
	setWorkspaceSortOrderRequestSchema,
	setWorkspaceShowDeferredRequestSchema,
	type Catalogue,
	type ConfirmedSession,
	type DesktopRequest,
} from "@tuxedo/contracts";

import { atomicWrite } from "./atomic-write";
import { Identity } from "./identity";
import { attempt, OperationFailure, readContents } from "./operation";
import { newTodoLine } from "./raw-todo-line";
import type { UndoChange } from "./session";
import { parseTodoFile } from "./todo-file";
import { WorkspaceCatalogue } from "./workspace-catalogue";
import { defaultColor, defaultName } from "./workspace-defaults";

export type LoadedSession = {
	session: ConfirmedSession["session"];
	todoContents?: string;
	/** Reverts the first Todo item that creating this session wrote. */
	undo?: UndoChange;
};

function todoFileReadMessage(error: PlatformError): string {
	if (error.reason._tag === "NotFound")
		return "This Todo file couldn’t be found. It may have been moved or deleted.";
	if (error.reason._tag === "PermissionDenied")
		return "Tuxedo doesn’t have permission to read this Todo file. Check its permissions and try again.";
	return "This Todo file couldn’t be opened. Check that it’s a readable plain-text file and try again.";
}

const readWorkspaceContents = (path: string) =>
	readContents(path).pipe(
		Effect.mapError((error) => new OperationFailure({ message: todoFileReadMessage(error) }))
	);

const unavailableCatalogue = (cataloguePath: string) => ({
	status: "unavailable" as const,
	error: `Cannot read Workspace catalogue at ${cataloguePath}. Check its permissions or restore a valid version-1 backup. The file has been preserved.`,
});
const readWorkspaceCatalogue = (cataloguePath: string) =>
	WorkspaceCatalogue.use((catalogue) => catalogue.read).pipe(
		Effect.catch((error) =>
			error._tag === "PlatformError" && error.reason._tag === "NotFound"
				? Effect.succeed({ version: 1 as const, workspaces: [], active_workspace_id: null })
				: Effect.fail(new OperationFailure({ message: unavailableCatalogue(cataloguePath).error }))
		)
	);

export function createWorkspaceLifecycle(cataloguePath: string) {
	// Only the latest native Save selection can authorize a file write.
	let selection:
		| {
				todoPath: string;
				creationToken: string;
				fingerprint: string | undefined;
				/** What Tuxedo wrote for this selection, once it has. */
				written: string | undefined;
		  }
		| undefined;
	const digest = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
	const fingerprint = (path: string) =>
		FileSystem.use((fs) => fs.readFile(path)).pipe(
			Effect.map(digest),
			Effect.catchTag("PlatformError", (error) =>
				error.reason._tag === "NotFound" ? Effect.succeed(undefined) : Effect.fail(error)
			)
		);
	const canonicalPath = (path: string) =>
		FileSystem.use((fs) =>
			fs
				.realPath(path)
				.pipe(
					Effect.catchTag("PlatformError", (error) =>
						error.reason._tag === "NotFound"
							? fs
									.realPath(dirname(path))
									.pipe(Effect.map((directory) => join(directory, basename(path))))
							: Effect.fail(error)
					)
				)
		);
	const selectNewFile = (path: string, replace: boolean) =>
		Effect.gen(function* () {
			const identity = yield* Identity;
			const todoPath = yield* canonicalPath(path);
			selection = {
				todoPath,
				creationToken: identity.uuid(),
				fingerprint: replace ? yield* fingerprint(todoPath) : undefined,
				written: undefined,
			};
			return { todoPath, creationToken: selection.creationToken };
		});
	// The native Save dialog confirmed replacing whatever the file holds now.
	const prepareTodoFile = (path: string) => selectNewFile(path, true);
	// Nobody confirmed a suggestion, so it only ever creates a file, even if one appears meanwhile.
	// Checks only names, so merely starting Tuxedo never reads a file the user did not choose.
	const suggestTodoFile = (directories: readonly string[]) =>
		Effect.gen(function* () {
			const fs = yield* FileSystem;
			for (const directory of directories) {
				if (!(yield* fs.exists(directory))) continue;
				const preferred = join(directory, "todo.txt");
				let path = preferred;
				for (let number = 2; yield* fs.exists(path); number++)
					path = join(directory, `todo ${number}.txt`);
				const existing = path === preferred ? null : preferred;
				return { ...(yield* selectNewFile(path, false)), existing };
			}
			return null;
		});
	const readCatalogue = () => readWorkspaceCatalogue(cataloguePath);
	const projectCatalogue = (
		catalogue: Catalogue
	): Effect.Effect<LoadedSession, never, FileSystem> =>
		Effect.gen(function* () {
			const active = catalogue.workspaces.find((w) => w.id === catalogue.active_workspace_id);
			if (!active) return { session: { status: "empty", catalogue, warning: null } };
			return yield* readWorkspaceContents(active.todo_path).pipe(
				Effect.map((todoContents) => ({
					session: {
						status: "ready" as const,
						catalogue,
						todo_file: parseTodoFile(active.todo_path, todoContents),
					},
					todoContents,
				})),
				Effect.catchTag("OperationFailure", (error) =>
					Effect.succeed({
						session: {
							status: "empty" as const,
							catalogue,
							warning: error.message,
						},
					})
				)
			);
		});
	const commitCatalogue = (catalogue: Catalogue, loaded: LoadedSession) =>
		WorkspaceCatalogue.use((store) => store.write(catalogue)).pipe(Effect.as(loaded));
	const patchWorkspace = (
		catalogue: Catalogue,
		id: string,
		patch: Partial<Catalogue["workspaces"][number]>
	): Catalogue => ({
		...catalogue,
		workspaces: catalogue.workspaces.map((w) => (w.id === id ? { ...w, ...patch } : w)),
	});
	const savePreferences = Effect.fnUntraced(function* (
		input: Pick<DesktopRequest<"setWorkspaceSortOrder">, "scope" | "revision" | "workspaceId">,
		preferences: Pick<Catalogue["workspaces"][number], "sort_order" | "show_deferred">,
		current: ConfirmedSession,
		todoContents: string | undefined
	) {
		if (
			current.scope !== input.scope ||
			current.revision !== input.revision ||
			current.session.status !== "ready" ||
			current.session.catalogue.active_workspace_id !== input.workspaceId
		)
			return yield* new OperationFailure({
				message: "The Workspace session changed. Try again.",
			});
		const previous = yield* readCatalogue();
		const active = previous.workspaces.find((w) => w.id === input.workspaceId);
		if (
			previous.active_workspace_id !== input.workspaceId ||
			!active ||
			active.todo_path !== current.session.todo_file.path
		)
			return yield* new OperationFailure({ message: "The Active workspace changed." });
		const catalogue = patchWorkspace(previous, input.workspaceId, preferences);
		return yield* commitCatalogue(catalogue, {
			session: { ...current.session, catalogue },
			todoContents,
		});
	});
	const switchTo = (previous: Catalogue, workspace: Catalogue["workspaces"][number]) =>
		Effect.gen(function* () {
			const todoContents = yield* readWorkspaceContents(workspace.todo_path);
			const todo_file = parseTodoFile(workspace.todo_path, todoContents);
			const catalogue = { ...previous, active_workspace_id: workspace.id };
			return yield* commitCatalogue(catalogue, {
				session: { status: "ready", catalogue, todo_file },
				todoContents,
			});
		});
	return {
		prepareTodoFile,
		suggestTodoFile,
		setSortOrder: (
			request: DesktopRequest<"setWorkspaceSortOrder">,
			current: ConfirmedSession,
			todoContents: string | undefined
		) =>
			attempt(() => setWorkspaceSortOrderRequestSchema.parse(request)).pipe(
				Effect.flatMap((input) =>
					savePreferences(input, { sort_order: input.sortOrder }, current, todoContents)
				)
			),
		setShowDeferred: (
			request: DesktopRequest<"setWorkspaceShowDeferred">,
			current: ConfirmedSession,
			todoContents: string | undefined
		) =>
			attempt(() => setWorkspaceShowDeferredRequestSchema.parse(request)).pipe(
				Effect.flatMap((input) =>
					savePreferences(input, { show_deferred: input.showDeferred }, current, todoContents)
				)
			),
		load: () =>
			readCatalogue().pipe(
				Effect.flatMap(projectCatalogue),
				Effect.catchTag("OperationFailure", () =>
					Effect.succeed({ session: unavailableCatalogue(cataloguePath) })
				)
			),
		createWorkspace: (request: DesktopRequest<"createWorkspace">) =>
			Effect.gen(function* () {
				const input = yield* attempt(() => createWorkspaceRequestSchema.parse(request));
				const fs = yield* FileSystem;
				const identity = yield* Identity;
				const previous = yield* readCatalogue();
				const creation = input.creationToken ? selection : undefined;
				if (
					input.creationToken &&
					(!creation ||
						creation.creationToken !== input.creationToken ||
						creation.todoPath !== input.todoPath)
				)
					return yield* new OperationFailure({
						message: "Choose the new Todo file’s location again before creating it.",
					});
				if (input.firstLine !== undefined && !creation)
					return yield* new OperationFailure({
						message: "Choose where to save the new Todo file first.",
					});
				const { firstLine } = input;
				const contents =
					firstLine === undefined
						? ""
						: yield* attempt(() => newTodoLine(firstLine, new Date(identity.now())));
				// A retry writes again only when its text differs from what we already wrote.
				const pending = creation?.written === contents ? undefined : creation;
				const todoPath = pending ? pending.todoPath : yield* fs.realPath(input.todoPath);
				const saved = previous.workspaces.find((w) => w.todo_path === todoPath);
				if (saved && !creation) return yield* switchTo(previous, saved);
				if (creation) {
					const catalogueFile = yield* canonicalPath(cataloguePath).pipe(
						Effect.catchTag("PlatformError", (error) =>
							error.reason._tag === "NotFound" ? Effect.succeed(undefined) : Effect.fail(error)
						)
					);
					// A missing catalogue has no realPath to normalize its case on macOS.
					if (todoPath.toLowerCase() === catalogueFile?.toLowerCase())
						return yield* new OperationFailure({
							message: "Choose a Todo file outside Tuxedo’s Workspace catalogue.",
						});
				}
				const workspace = {
					id: identity.uuid(),
					name: input.name ?? defaultName(todoPath, previous.workspaces),
					color: input.color ?? defaultColor(previous.workspaces),
					todo_path: todoPath,
					created_at: identity.now(),
				};
				const catalogue = yield* attempt(() =>
					catalogueSchema.parse({
						...previous,
						active_workspace_id: workspace.id,
						workspaces: [...previous.workspaces, workspace],
					})
				);
				return yield* Effect.gen(function* () {
					if (pending) {
						if ((yield* fingerprint(todoPath)) !== pending.fingerprint)
							return yield* new OperationFailure({
								message:
									"The selected file changed. Choose its location again to confirm replacement, or open it as an existing Todo file.",
							});
						const wrote = () => {
							pending.written = contents;
							pending.fingerprint = digest(contents);
						};
						if (pending.fingerprint === undefined) {
							yield* Effect.scoped(
								Effect.gen(function* () {
									const handle = yield* fs.open(todoPath, { flag: "wx", mode: 0o600 });
									if (contents !== "")
										yield* handle
											.writeAll(new TextEncoder().encode(contents))
											.pipe(Effect.onError(() => Effect.ignore(fs.remove(todoPath))));
									wrote();
									yield* handle.sync;
								})
							);
						} else {
							const info = yield* fs.stat(todoPath);
							yield* atomicWrite(todoPath, contents, info.mode);
							wrote();
						}
					}
					const todoContents = yield* readWorkspaceContents(todoPath);
					const todo_file = parseTodoFile(todoPath, todoContents);
					if (todo_file.skipped.length)
						return yield* new OperationFailure({ message: "Todo file contains skipped lines." });
					return yield* commitCatalogue(catalogue, {
						session: { status: "ready", catalogue, todo_file },
						todoContents,
						// After an external edit, Undo would erase more than the first Todo item.
						...(firstLine !== undefined && todoContents === contents
							? { undo: { contents: "", label: "Undo creation" as const } }
							: {}),
					});
				}).pipe(
					Effect.mapError((error) =>
						creation?.written !== undefined
							? new OperationFailure({
									message: `The Todo file at ${todoPath} was created or replaced, but Workspace setup failed. The file has been preserved. Submit again to open it without rewriting it. ${error.message}`,
								})
							: error
					)
				);
			}),
		switchWorkspace: (request: DesktopRequest<"switchWorkspace">) =>
			Effect.gen(function* () {
				const { workspaceId } = yield* attempt(() => switchWorkspaceRequestSchema.parse(request));
				const previous = yield* readCatalogue();
				const workspace = previous.workspaces.find((w) => w.id === workspaceId);
				if (!workspace)
					return yield* new OperationFailure({ message: "Workspace does not exist." });
				return yield* switchTo(previous, workspace);
			}).pipe(
				Effect.catchTag("PlatformError", () =>
					Effect.fail(
						new OperationFailure({
							message: "This Workspace couldn’t be opened. Please try again.",
						})
					)
				)
			),
		editWorkspace: (request: DesktopRequest<"editWorkspace">) =>
			Effect.gen(function* () {
				const { workspaceId, name, color } = yield* attempt(() =>
					editWorkspaceRequestSchema.parse(request)
				);
				const previous = yield* readCatalogue();
				if (!previous.workspaces.some((w) => w.id === workspaceId))
					return yield* new OperationFailure({ message: "Workspace does not exist." });
				if (
					previous.workspaces.some(
						(w) => w.id !== workspaceId && w.name.toLowerCase() === name.toLowerCase()
					)
				)
					return yield* new OperationFailure({
						message: `Another Workspace is already named ${name}.`,
					});
				const catalogue = patchWorkspace(previous, workspaceId, { name, color });
				return yield* commitCatalogue(catalogue, yield* projectCatalogue(catalogue));
			}),
		locateTodoFile: (request: DesktopRequest<"locateTodoFile">) =>
			Effect.gen(function* () {
				const input = yield* attempt(() => locateTodoFileRequestSchema.parse(request));
				const previous = yield* readCatalogue();
				const workspace = previous.workspaces.find((w) => w.id === input.workspaceId);
				if (!workspace)
					return yield* new OperationFailure({ message: "Workspace does not exist." });
				const todo_path = yield* canonicalPath(input.todoPath);
				const owner = previous.workspaces.find(
					(w) => w.id !== workspace.id && w.todo_path === todo_path
				);
				if (owner)
					return yield* new OperationFailure({
						message: `${owner.name} already uses this Todo file.`,
					});
				return yield* switchTo(patchWorkspace(previous, workspace.id, { todo_path }), {
					...workspace,
					todo_path,
				});
			}),
		deleteWorkspace: (request: DesktopRequest<"deleteWorkspace">) =>
			Effect.gen(function* () {
				const { workspaceId } = yield* attempt(() => deleteWorkspaceRequestSchema.parse(request));
				const previous = yield* readCatalogue();
				if (!previous.workspaces.some((w) => w.id === workspaceId))
					return yield* new OperationFailure({ message: "Workspace does not exist." });
				const catalogue = yield* attempt(() =>
					catalogueSchema.parse({
						...previous,
						workspaces: previous.workspaces.filter((w) => w.id !== workspaceId),
						active_workspace_id:
							previous.active_workspace_id === workspaceId ? null : previous.active_workspace_id,
					})
				);
				const loaded = yield* projectCatalogue(catalogue);
				return yield* commitCatalogue(catalogue, loaded);
			}),
	};
}
