import { join } from "node:path";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, layer } from "@effect/vitest";
import { Context, Effect, Layer, Ref } from "effect";
import { FileSystem } from "effect/FileSystem";

import { identityLayer } from "./identity";
import { OperationFailure } from "./operation";
import { WorkspaceSession, sessionLayer } from "./session";
import {
	WorkspaceCatalogueTestState,
	workspaceCatalogueTestLayer,
} from "./testing/workspace-catalogue";

const fixture = Effect.gen(function* () {
	const fs = yield* FileSystem;
	const directory = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
	const todoPath = join(directory, "todo.txt");
	const cataloguePath = join(directory, "workspaces.json");
	yield* fs.writeFileString(todoPath, "First\n");
	const services = yield* Layer.build(
		sessionLayer(cataloguePath, undefined, () => {}).pipe(
			Layer.provideMerge(workspaceCatalogueTestLayer()),
			Layer.provide(identityLayer)
		)
	);
	return {
		fs,
		todoPath,
		cataloguePath,
		session: Context.get(services, WorkspaceSession),
		state: Context.get(services, WorkspaceCatalogueTestState),
	};
});

layer(NodeFileSystem.layer, { excludeTestServices: true })("session test layers", (it) => {
	it.effect("Save-path selection and invalid Workspace submission create no Todo file", () =>
		Effect.gen(function* () {
			const { fs, todoPath, session } = yield* fixture;
			const path = join(todoPath, "..", "work.txt");
			const selected = yield* session.prepareTodoFile(path);
			expect(yield* fs.exists(path)).toBe(false);
			expect(
				yield* session.createWorkspace({ name: " ", color: "green", ...selected })
			).toMatchObject({
				status: "rejected",
			});
			expect(yield* fs.exists(path)).toBe(false);
		})
	);
	it.effect("Workspace lifecycle and Todo-item mutations share the injected catalogue", () =>
		Effect.gen(function* () {
			const { fs, todoPath, cataloguePath, session, state } = yield* fixture;
			const created = yield* session.createWorkspace({ name: "Work", color: "blue", todoPath });
			if (created.status !== "applied" || created.confirmed.session.status !== "ready")
				throw Error("setup");
			expect((yield* Ref.get(state)).catalogue.workspaces).toMatchObject([{ name: "Work" }]);
			expect(
				yield* session.deleteTodo({
					scope: created.confirmed.scope,
					revision: created.confirmed.revision,
					workspaceId: created.confirmed.session.catalogue.active_workspace_id!,
					lineNumber: 1,
					expectedRaw: "First",
				})
			).toMatchObject({ status: "applied" });
			expect(yield* fs.readFileString(todoPath)).toBe("");
			expect(yield* fs.exists(cataloguePath)).toBe(false);
		})
	);
	it.effect(
		"a saved new file survives catalogue failure and explicit retry preserves later edits",
		() =>
			Effect.gen(function* () {
				const { fs, todoPath, session, state } = yield* fixture;
				yield* session.createWorkspace({ name: "Previous", color: "blue", todoPath });
				const before = yield* session.readSession({});
				const selected = yield* session.prepareTodoFile(join(todoPath, "..", "new.txt"));
				const request = { name: "New", color: "green" as const, ...selected };
				yield* Ref.update(state, (current) => ({
					...current,
					writeFailure: new OperationFailure({ message: "Write denied" }),
				}));
				expect(yield* session.createWorkspace(request)).toMatchObject({
					status: "rejected",
					message: expect.stringContaining("file has been preserved"),
				});
				expect(yield* fs.readFileString(selected.todoPath)).toBe("");
				expect(yield* session.readSession({})).toEqual(before);
				yield* Ref.update(state, (current) => ({ ...current, writeFailure: undefined }));
				yield* fs.remove(selected.todoPath);
				yield* fs.symlink(todoPath, selected.todoPath);
				expect(yield* session.createWorkspace(request)).toMatchObject({ status: "rejected" });
				expect(yield* fs.readFileString(todoPath)).toBe("First\n");
				yield* fs.remove(selected.todoPath);
				yield* fs.writeFileString(selected.todoPath, "Written elsewhere\r\n");
				yield* Ref.update(state, (current) => ({ ...current, writeFailure: undefined }));
				expect(yield* session.createWorkspace(request)).toMatchObject({
					status: "applied",
					confirmed: { session: { todo_file: { items: [{ description: "Written elsewhere" }] } } },
				});
				expect(yield* fs.readFileString(selected.todoPath)).toBe("Written elsewhere\r\n");
			})
	);
	for (const exists of [false, true]) {
		it.effect(
			`Save selection cannot use the Workspace catalogue as a Todo file (${exists ? "existing" : "missing"})`,
			() =>
				Effect.gen(function* () {
					const { fs, todoPath, cataloguePath, session, state } = yield* fixture;
					yield* session.createWorkspace({ name: "Previous", color: "blue", todoPath });
					const before = yield* session.readSession({});
					const contents = JSON.stringify((yield* Ref.get(state)).catalogue);
					if (exists) yield* fs.writeFileString(cataloguePath, contents);
					const selected = yield* session.prepareTodoFile(cataloguePath);
					expect(
						yield* session.createWorkspace({ name: "Unsafe", color: "green", ...selected })
					).toMatchObject({ status: "rejected" });
					expect(yield* session.readSession({})).toEqual(before);
					if (exists) expect(yield* fs.readFileString(cataloguePath)).toBe(contents);
					else expect(yield* fs.exists(cataloguePath)).toBe(false);
					const caseVariant = yield* session.prepareTodoFile(
						join(cataloguePath, "..", "Workspaces.JSON")
					);
					expect(
						yield* session.createWorkspace({ name: "Unsafe", color: "green", ...caseVariant })
					).toMatchObject({ status: "rejected" });
					if (exists) expect(yield* fs.readFileString(cataloguePath)).toBe(contents);
					else expect(yield* fs.exists(caseVariant.todoPath)).toBe(false);
				})
		);
	}
	it.effect("an unavailable Save destination preserves the previous session and catalogue", () =>
		Effect.gen(function* () {
			const { fs, todoPath, session, state } = yield* fixture;
			yield* session.createWorkspace({ name: "Previous", color: "blue", todoPath });
			const before = yield* session.readSession({});
			const directory = join(todoPath, "..", "destination");
			yield* fs.makeDirectory(directory);
			const selected = yield* session.prepareTodoFile(join(directory, "new.txt"));
			yield* fs.remove(directory, { recursive: true });
			expect(
				yield* session.createWorkspace({ name: "New", color: "blue", ...selected })
			).toMatchObject({ status: "rejected" });
			expect(yield* fs.exists(selected.todoPath)).toBe(false);
			expect(yield* session.readSession({})).toEqual(before);
			expect((yield* Ref.get(state)).catalogue.workspaces).toHaveLength(1);
		})
	);
	it.effect(
		"replacement requires a current native Save selection and validates duplicates before writing",
		() =>
			Effect.gen(function* () {
				const { fs, todoPath, session } = yield* fixture;
				yield* session.createWorkspace({ name: "Previous", color: "blue", todoPath });
				const path = join(todoPath, "..", "existing.txt");
				yield* fs.writeFileString(path, "Keep me\r\n");
				const selected = yield* session.prepareTodoFile(path);
				expect(yield* fs.readFileString(path)).toBe("Keep me\r\n");
				expect(
					yield* session.createWorkspace({ name: "Previous", color: "blue", ...selected })
				).toMatchObject({ status: "rejected" });
				expect(yield* fs.readFileString(path)).toBe("Keep me\r\n");
				expect(
					yield* session.createWorkspace({
						name: "New",
						color: "blue",
						todoPath: path,
						creationToken: "550e8400-e29b-41d4-a716-446655440000",
					})
				).toMatchObject({ status: "rejected" });
				yield* fs.writeFileString(path, "Changed since selection\n");
				expect(
					yield* session.createWorkspace({ name: "New", color: "blue", ...selected })
				).toMatchObject({ status: "rejected", message: expect.stringContaining("file changed") });
				expect(yield* fs.readFileString(path)).toBe("Changed since selection\n");
				const confirmed = yield* session.prepareTodoFile(path);
				expect(
					yield* session.createWorkspace({ name: "New", color: "blue", ...confirmed })
				).toMatchObject({ status: "applied" });
				expect(yield* fs.readFileString(path)).toBe("");
			})
	);
	it.effect("duplicate canonical Todo-file references cannot be replaced", () =>
		Effect.gen(function* () {
			const { fs, todoPath, session } = yield* fixture;
			yield* session.createWorkspace({ name: "Previous", color: "blue", todoPath });
			const alias = join(todoPath, "..", "alias.txt");
			yield* fs.symlink(todoPath, alias);
			const selected = yield* session.prepareTodoFile(alias);
			expect(
				yield* session.createWorkspace({ name: "Duplicate", color: "green", ...selected })
			).toMatchObject({ status: "rejected" });
			expect(yield* fs.readFileString(todoPath)).toBe("First\n");
		})
	);

	it.effect(
		"the first Todo item creates a new file beside an existing one, and Undo empties it",
		() =>
			Effect.gen(function* () {
				const { fs, todoPath, session, state } = yield* fixture;
				const suggested = yield* session.suggestTodoFile([join(todoPath, "..")]);
				if (suggested === null) throw Error("Expected a suggestion");
				const { existing, ...file } = suggested;
				expect(existing).toBe(todoPath);
				expect(yield* fs.exists(file.todoPath)).toBe(false);

				// A retry after a failed setup writes the text the user submits now.
				yield* Ref.update(state, (current) => ({
					...current,
					writeFailure: new OperationFailure({ message: "Write denied" }),
				}));
				expect(yield* session.createWorkspace({ ...file, firstLine: "Call" })).toMatchObject({
					status: "rejected",
				});
				yield* Ref.update(state, (current) => ({ ...current, writeFailure: undefined }));
				const created = yield* session.createWorkspace({ ...file, firstLine: "Call Sam @phone" });
				if (created.status !== "applied" || created.confirmed.session.status !== "ready")
					throw Error("setup");
				expect(yield* fs.readFileString(file.todoPath)).toMatch(
					/^\d{4}-\d{2}-\d{2} Call Sam @phone$/
				);
				expect(yield* fs.readFileString(todoPath)).toBe("First\n");
				expect(created.confirmed.undoLabel).toBe("Undo creation");
				yield* session.undoTodo({
					scope: created.confirmed.scope,
					revision: created.confirmed.revision,
					workspaceId: created.confirmed.session.catalogue.active_workspace_id!,
				});
				expect(yield* fs.readFileString(file.todoPath)).toBe("");
			})
	);
	it.effect("a retried first Todo item offers no Undo over an external edit", () =>
		Effect.gen(function* () {
			const { fs, todoPath, session, state } = yield* fixture;
			const suggested = yield* session.suggestTodoFile([join(todoPath, "..")]);
			if (suggested === null) throw Error("Expected a suggestion");
			const { existing: _, ...file } = suggested;
			const request = { ...file, firstLine: "Call Sam" };
			yield* Ref.update(state, (current) => ({
				...current,
				writeFailure: new OperationFailure({ message: "Write denied" }),
			}));
			yield* session.createWorkspace(request);
			yield* fs.writeFileString(file.todoPath, "\nWritten elsewhere\n", { flag: "a" });
			yield* Ref.update(state, (current) => ({ ...current, writeFailure: undefined }));
			const created = yield* session.createWorkspace(request);
			expect(created).toMatchObject({
				status: "applied",
				confirmed: { session: { todo_file: { items: [{}, { raw: "Written elsewhere" }] } } },
			});
			expect(created.status === "applied" && created.confirmed.undoLabel).toBeUndefined();
		})
	);
	it.effect("a suggestion never replaces a file synced in while it was being made", () =>
		Effect.gen(function* () {
			const fs = yield* FileSystem;
			// The name check still sees a free name although the file has just arrived.
			const { todoPath, session } = yield* fixture.pipe(
				Effect.provideService(FileSystem, {
					...fs,
					exists: (path) => (path.endsWith("todo.txt") ? Effect.succeed(false) : fs.exists(path)),
				})
			);
			const suggested = yield* session.suggestTodoFile([join(todoPath, "..")]);
			if (suggested === null) throw Error("Expected a suggestion");
			const { existing: _, ...file } = suggested;
			expect(file.todoPath).toBe(todoPath);
			expect(yield* session.createWorkspace({ ...file, firstLine: "Call Sam" })).toMatchObject({
				status: "rejected",
			});
			expect(yield* fs.readFileString(todoPath)).toBe("First\n");
		})
	);
	it.effect("a file that appears at the suggested location is never replaced", () =>
		Effect.gen(function* () {
			const { fs, todoPath, session } = yield* fixture;
			const suggested = yield* session.suggestTodoFile([join(todoPath, "..")]);
			if (suggested === null) throw Error("Expected a suggestion");
			const { existing: _, ...file } = suggested;
			yield* fs.writeFileString(file.todoPath, "Synced meanwhile\n");
			expect(yield* session.createWorkspace({ ...file, firstLine: "Call Sam" })).toMatchObject({
				status: "rejected",
			});
			expect(yield* fs.readFileString(file.todoPath)).toBe("Synced meanwhile\n");
		})
	);
	it.effect("opened files get unique names and colors, and a saved one just opens", () =>
		Effect.gen(function* () {
			const { fs, todoPath, session, state } = yield* fixture;
			const folder = join(todoPath, "..", "errands");
			yield* fs.makeDirectory(folder);
			yield* fs.writeFileString(join(folder, "todo.txt"), "Second\n");
			yield* session.createWorkspace({ todoPath });
			yield* session.createWorkspace({ todoPath: join(folder, "todo.txt") });
			expect(yield* session.createWorkspace({ todoPath })).toMatchObject({
				status: "applied",
				confirmed: { session: { todo_file: { path: todoPath } } },
			});
			expect((yield* Ref.get(state)).catalogue.workspaces).toMatchObject([
				{ name: "Todo", color: "blue" },
				{ name: "Errands", color: "green" },
			]);
		})
	);
	it.effect("renaming keeps Undo, and locating a moved file keeps the Workspace", () =>
		Effect.gen(function* () {
			const { fs, todoPath, session } = yield* fixture;
			const created = yield* session.createWorkspace({ todoPath });
			if (created.status !== "applied" || created.confirmed.session.status !== "ready")
				throw Error("setup");
			const workspaceId = created.confirmed.session.catalogue.active_workspace_id!;
			const { scope, revision } = created.confirmed;
			yield* session.appendTodoLine({ scope, revision, workspaceId, raw: "Another" });
			expect(
				yield* session.editWorkspace({ workspaceId, name: "Work", color: "red" })
			).toMatchObject({ status: "applied", confirmed: { undoLabel: "Undo creation" } });

			const moved = join(todoPath, "..", "moved.txt");
			yield* fs.rename(todoPath, moved);
			expect(yield* session.refreshSession({})).toMatchObject({ session: { status: "empty" } });
			expect(yield* session.locateTodoFile({ workspaceId, todoPath: moved })).toMatchObject({
				status: "applied",
				confirmed: {
					session: {
						status: "ready",
						catalogue: { workspaces: [{ id: workspaceId, name: "Work", todo_path: moved }] },
					},
				},
			});
		})
	);

	it.effect("catalogue read failure can recover without rebuilding the session", () =>
		Effect.gen(function* () {
			const { session, state } = yield* fixture;
			yield* Ref.update(state, (current) => ({
				...current,
				readFailure: new OperationFailure({ message: "Read denied" }),
			}));
			expect(yield* session.refreshSession({})).toMatchObject({
				session: { status: "unavailable", error: expect.stringContaining("Check its permissions") },
			});
			yield* Ref.update(state, (current) => ({ ...current, readFailure: undefined }));
			expect(yield* session.refreshSession({})).toMatchObject({
				session: { status: "empty", catalogue: { workspaces: [] } },
			});
		})
	);

	it.effect(
		"failed catalogue persistence preserves confirmed state and permits a later creation",
		() =>
			Effect.gen(function* () {
				const { fs, todoPath, session, state } = yield* fixture;
				const before = yield* session.refreshSession({});
				yield* Ref.update(state, (current) => ({
					...current,
					writeFailure: new OperationFailure({ message: "Write denied" }),
				}));
				const request = { name: "Work", color: "blue" as const, todoPath };
				expect(yield* session.createWorkspace(request)).toMatchObject({
					status: "rejected",
					message: "Cannot create Workspace: Write denied",
				});
				expect(yield* session.refreshSession({})).toEqual(before);
				expect((yield* Ref.get(state)).catalogue.workspaces).toEqual([]);
				expect(yield* fs.readFileString(todoPath)).toBe("First\n");
				yield* Ref.update(state, (current) => ({ ...current, writeFailure: undefined }));
				expect(yield* session.createWorkspace(request)).toMatchObject({ status: "applied" });
				expect((yield* Ref.get(state)).catalogue.workspaces).toHaveLength(1);
			})
	);
});
