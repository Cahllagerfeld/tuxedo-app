import { dirname, join } from "node:path";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, layer } from "@effect/vitest";
import { Context, Effect, Layer } from "effect";
import { FileSystem } from "effect/FileSystem";
import * as PlatformError from "effect/PlatformError";

import { WorkspaceSession, workspaceSessionLayer, Identity, identityLayer } from "@tuxedo/backend";
import type { TodoFileChange } from "@tuxedo/contracts";

import { readConfirmation } from "./testing/read-confirmation";

type SessionDependencies = {
	filesystem?: FileSystem;
	identity?: Identity["Service"];
	initial?: string;
	onTodoFileChanged?: (event: TodoFileChange) => void;
};

const setup = (dependencies: SessionDependencies = {}) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem;
		const directory = yield* fs.makeTempDirectoryScoped();
		const todoPath = join(directory, "todo.txt");
		yield* fs.writeFileString(todoPath, dependencies.initial ?? "First\r\nLast");
		const services = yield* Layer.build(
			workspaceSessionLayer(
				join(directory, "workspaces.json"),
				undefined,
				dependencies.onTodoFileChanged
			).pipe(
				Layer.provide(Layer.succeed(FileSystem, dependencies.filesystem ?? fs)),
				Layer.provide(
					dependencies.identity ? Layer.succeed(Identity, dependencies.identity) : identityLayer
				)
			)
		);
		const session = Context.get(services, WorkspaceSession);
		const created = yield* session.createWorkspace({ name: "Work", color: "blue", todoPath });
		if (created.status !== "applied" || created.confirmed.session.status !== "ready")
			throw Error(JSON.stringify(created));
		const target = {
			scope: created.confirmed.scope,
			revision: created.confirmed.revision,
			workspaceId: created.confirmed.session.catalogue.active_workspace_id!,
		};
		return { fs, directory, todoPath, session, confirmed: created.confirmed, target };
	});

const fixedDate = {
	uuid: () => crypto.randomUUID(),
	now: () => new Date(2030, 0, 2, 12).toISOString(),
};
const readBytes = (fs: FileSystem, path: string) =>
	fs
		.readFile(path)
		.pipe(Effect.map((bytes) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes)));

layer(NodeFileSystem.layer, { excludeTestServices: true })("Effect Todo-item editor", (it) => {
	it.effect("Quick add inserts the injected local date only when Creation date is omitted", () =>
		Effect.gen(function* () {
			const { fs, todoPath, session, target } = yield* setup({
				identity: {
					uuid: () => crypto.randomUUID(),
					now: () => new Date(2020, 4, 24, 12).toISOString(),
				},
			});
			const first = yield* session.appendTodoLine({ ...target, raw: "(B) Added" });
			if (first.status !== "applied") throw Error(JSON.stringify(first));
			const second = yield* session.appendTodoLine({
				...target,
				revision: first.confirmed.revision,
				raw: "2019-01-01 Dated",
			});
			expect(second.status).toBe("applied");
			expect(yield* fs.readFileString(todoPath)).toBe(
				"First\r\nLast\r\n(B) 2020-05-24 Added\r\n2019-01-01 Dated"
			);
		})
	);

	it.effect("the Quick add panel appends after unseen changes and tells the List", () =>
		Effect.gen(function* () {
			const changes: TodoFileChange[] = [];
			const { fs, todoPath, session, target } = yield* setup({
				identity: fixedDate,
				onTodoFileChanged: (event) => changes.push(event),
			});
			const { scope, workspaceId } = target;
			yield* fs.writeFileString(todoPath, "First\r\nExternal\r\n");
			const added = yield* session.quickAddLine({ workspaceId, raw: "Panel" });
			if (added.status !== "applied") throw Error(JSON.stringify(added));
			const contents = "First\r\nExternal\r\n2030-01-02 Panel\r\n";
			expect(yield* fs.readFileString(todoPath)).toBe(contents);
			const { revision } = added.confirmed;
			expect(changes).toMatchObject([{ scope, revision, workspaceId }]);

			expect(
				yield* session.quickAddLine({ workspaceId: crypto.randomUUID(), raw: "Elsewhere" })
			).toMatchObject({ status: "rejected" });
			expect(yield* fs.readFileString(todoPath)).toBe(contents);

			yield* session.undoTodo({ scope, revision, workspaceId });
			expect(yield* fs.readFileString(todoPath)).toBe("First\r\nExternal\r\n");
		})
	);

	it.effect("a failed sync preserves disk and confirmed data, cleans up, and permits retry", () =>
		Effect.gen(function* () {
			const fs = yield* FileSystem;
			let fail = false;
			const fixture = yield* setup({
				filesystem: {
					...fs,
					open: (path, options) =>
						fs.open(path, options).pipe(
							Effect.map((handle) => {
								const sync = handle.sync;
								return Object.defineProperty(handle, "sync", {
									value: Effect.suspend(() =>
										fail
											? Effect.fail(
													PlatformError.systemError({
														_tag: "PermissionDenied",
														module: "FileSystem",
														method: "sync",
														description: "sync denied",
													})
												)
											: sync
									),
								});
							})
						),
				},
			});
			const append = fixture.session.appendTodoLine({ ...fixture.target, raw: "2030-01-02 Added" });
			fail = true;
			expect(yield* append).toMatchObject({
				status: "rejected",
				message: expect.stringContaining("sync denied"),
			});
			expect(yield* fs.readFileString(fixture.todoPath)).toBe("First\r\nLast");
			expect(yield* readConfirmation(fixture.session)).toEqual(fixture.confirmed);
			expect((yield* fs.readDirectory(fixture.directory)).toSorted()).toEqual([
				"todo.txt",
				"workspaces.json",
			]);
			fail = false;
			expect(yield* append).toMatchObject({ status: "applied" });
			expect(yield* fs.readFileString(fixture.todoPath)).toBe("First\r\nLast\r\n2030-01-02 Added");
		})
	);

	it.effect("raw edit conflicts when an identical line is inserted above its target", () =>
		Effect.gen(function* () {
			const { fs, todoPath, session, target } = yield* setup();
			yield* fs.writeFileString(todoPath, "First\r\nFirst\r\nLast");
			const outcome = yield* session.editTodoLine({
				...target,
				lineNumber: 1,
				expectedRaw: "First",
				raw: "Changed",
			});
			expect(outcome).toMatchObject({
				status: "conflict",
				confirmed: { todo_file: { items: [{ raw: "First" }, { raw: "First" }, { raw: "Last" }] } },
			});
			expect(yield* fs.readFileString(todoPath)).toBe("First\r\nFirst\r\nLast");
		})
	);

	it.effect("Quick add and deleting the first item keep the leading BOM; Undo restores bytes", () =>
		Effect.gen(function* () {
			const initial = "\uFEFF(A) First\nMiddle\r\nLast";
			const { fs, todoPath, session, target } = yield* setup({ initial, identity: fixedDate });
			const added = yield* session.appendTodoLine({ ...target, raw: "Buy  milk +Home" });
			if (added.status !== "applied") throw Error(JSON.stringify(added));
			const appended = `${initial}\n2030-01-02 Buy  milk +Home`;
			expect(yield* readBytes(fs, todoPath)).toBe(appended);
			const deleted = yield* session.deleteTodo({
				...target,
				revision: added.confirmed.revision,
				lineNumber: 1,
				expectedRaw: "(A) First",
			});
			if (deleted.status !== "applied") throw Error(JSON.stringify(deleted));
			expect(yield* readBytes(fs, todoPath)).toBe(
				"\uFEFFMiddle\r\nLast\n2030-01-02 Buy  milk +Home"
			);
			const undone = yield* session.undoTodo({ ...target, revision: deleted.confirmed.revision });
			expect(undone.status).toBe("applied");
			expect(yield* readBytes(fs, todoPath)).toBe(appended);
		})
	);

	it.effect("raw completion generates one successor; editing completed history does not", () =>
		Effect.gen(function* () {
			const open = "(A) Call  rec:1w due:2030-01-01";
			const { fs, todoPath, session, target } = yield* setup({
				initial: `${open}\r\nOther\n`,
				identity: fixedDate,
			});
			const done = yield* session.editTodoLine({
				...target,
				lineNumber: 1,
				expectedRaw: open,
				raw: `x ${open}`,
			});
			expect(done).toMatchObject({ status: "applied", notice: "Next occurrence due 2030-01-09." });
			if (done.status !== "applied") throw Error(JSON.stringify(done));
			const completed = "x 2030-01-02 Call  rec:1w due:2030-01-01 pri:A tuxedo-generated:1";
			const generated = `${completed}\r\n(A) 2030-01-02 Call rec:1w due:2030-01-09\r\nOther\n`;
			expect(yield* fs.readFileString(todoPath)).toBe(generated);
			const edit = {
				...target,
				revision: done.confirmed.revision,
				lineNumber: 1,
				expectedRaw: completed,
			};
			const unmarked = yield* session.editTodoLine({
				...edit,
				raw: completed.replace(" tuxedo-generated:1", ""),
			});
			expect(unmarked.status).toBe("rejected");
			const history = yield* session.editTodoLine({
				...edit,
				revision: (yield* readConfirmation(session)).revision,
				raw: completed.replace("Call", "Call Sam"),
			});
			if (history.status !== "applied") throw Error(JSON.stringify(history));
			expect(yield* fs.readFileString(todoPath)).toBe(generated.replace("Call", "Call Sam"));
			const undone = yield* session.undoTodo({ ...target, revision: history.confirmed.revision });
			expect(undone.status).toBe("applied");
			expect(yield* fs.readFileString(todoPath)).toBe(generated);
		})
	);

	it.effect("scheduling rewrites only the effective date and refuses to complete the item", () =>
		Effect.gen(function* () {
			const line = "(A) Call  Sam due:2030-01-01 +Launch due:soon\tt:2030-02-01 t:x";
			const unsafe = "due:2030-01-10 x Check mail rec:1w";
			const { fs, todoPath, session, target } = yield* setup({ initial: `${line}\n${unsafe}\n` });
			const edit = { ...target, lineNumber: 1, expectedRaw: line };
			const due = yield* session.editTodoLine({
				...edit,
				schedule: { field: "due", date: "2030-03-01" },
			});
			if (due.status !== "applied") throw Error(JSON.stringify(due));
			const scheduled = "(A) Call  Sam due:2030-01-01 +Launch due:2030-03-01\tt:2030-02-01 t:x";
			const cleared = yield* session.editTodoLine({
				...edit,
				revision: due.confirmed.revision,
				expectedRaw: scheduled,
				schedule: { field: "t", date: null },
			});
			if (cleared.status !== "applied") throw Error(JSON.stringify(cleared));
			const kept = `(A) Call  Sam due:2030-01-01 +Launch due:2030-03-01\n${unsafe}\n`;
			expect(yield* fs.readFileString(todoPath)).toBe(kept);
			const refused = yield* session.editTodoLine({
				...target,
				revision: cleared.confirmed.revision,
				lineNumber: 2,
				expectedRaw: unsafe,
				schedule: { field: "due", date: null },
			});
			expect(refused).toMatchObject({ status: "rejected" });
			expect(yield* fs.readFileString(todoPath)).toBe(kept);
		})
	);

	it.effect("an external save just before rename conflicts and is kept", () =>
		Effect.gen(function* () {
			const fs = yield* FileSystem;
			let external: string | undefined;
			const fixture = yield* setup({
				filesystem: {
					...fs,
					chmod: (path, mode) =>
						Effect.gen(function* () {
							if (external !== undefined && path.includes(".tuxedo-")) {
								yield* fs.writeFileString(join(dirname(path), "todo.txt"), external);
								external = undefined;
							}
							return yield* fs.chmod(path, mode);
						}),
				},
			});
			external = "First\r\nExternal";
			const outcome = yield* fixture.session.appendTodoLine({ ...fixture.target, raw: "Added" });
			expect(outcome).toMatchObject({
				status: "conflict",
				confirmed: { todo_file: { items: [{ raw: "First" }, { raw: "External" }] } },
			});
			expect(yield* fs.readFileString(fixture.todoPath)).toBe("First\r\nExternal");
			expect((yield* fs.readDirectory(fixture.directory)).toSorted()).toEqual([
				"todo.txt",
				"workspaces.json",
			]);
		})
	);
});
