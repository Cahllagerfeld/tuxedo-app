import { readConfirmation } from "./testing/read-confirmation";
import { expect, layer } from "@effect/vitest";
import { Context, Effect, Fiber, Layer } from "effect";
import { FileSystem } from "effect/FileSystem";
import * as PlatformError from "effect/PlatformError";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { dirname, join } from "node:path";
import { WorkspaceSession, workspaceSessionLayer, Identity, identityLayer } from "@tuxedo/backend";

type SessionDependencies = {
	filesystem?: FileSystem;
	identity?: Identity["Service"];
	initial?: string;
};

const setup = (dependencies: SessionDependencies = {}) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem;
		const directory = yield* fs.makeTempDirectoryScoped();
		const todoPath = join(directory, "todo.txt");
		yield* fs.writeFileString(todoPath, dependencies.initial ?? "First\r\nLast");
		const services = yield* Layer.build(
			workspaceSessionLayer(join(directory, "workspaces.json")).pipe(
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
		const createRequest = {
			...target,
			description: "Added",
			projects: [],
			contexts: [],
			creationDate: null,
		};
		const editRequest = {
			...createRequest,
			lineNumber: 1,
			expectedRaw: "First",
			completed: false,
			completionDate: null,
		};
		const save = (operation: "createTodo" | "editTodo") =>
			operation === "createTodo"
				? session.createTodo(createRequest)
				: session.editTodo(editRequest);
		return {
			fs,
			directory,
			todoPath,
			session,
			services,
			confirmed: created.confirmed,
			target,
			createRequest,
			editRequest,
			save,
		};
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
	it.effect("creation uses the injected local date only when Creation date is omitted", () =>
		Effect.gen(function* () {
			const { fs, todoPath, session, target } = yield* setup({
				identity: {
					uuid: () => crypto.randomUUID(),
					now: () => new Date(2020, 4, 24, 12).toISOString(),
				},
			});
			const first = yield* session.createTodo({
				...target,
				description: "Added",
				projects: [],
				contexts: [],
			});
			expect(first.status).toBe("applied");
			expect(yield* fs.readFileString(todoPath)).toBe("First\r\nLast\r\n2020-05-24 Added");
			if (first.status !== "applied") throw Error("creation failed");
			const second = yield* session.createTodo({
				...target,
				revision: first.confirmed.revision,
				description: "Undated",
				projects: [],
				contexts: [],
				creationDate: null,
			});
			expect(second.status).toBe("applied");
			expect(yield* fs.readFileString(todoPath)).toBe(
				"First\r\nLast\r\n2020-05-24 Added\r\nUndated"
			);
		})
	);

	for (const operation of ["createTodo", "editTodo"] as const) {
		for (const method of ["sync", "rename"] as const) {
			it.effect(
				`${operation}: failed ${method} preserves disk and confirmed data, cleans resources, and permits retry`,
				() =>
					Effect.gen(function* () {
						const fs = yield* FileSystem;
						let fail = false;
						const failure = Effect.fail(
							PlatformError.systemError({
								_tag: "PermissionDenied",
								module: "FileSystem",
								method,
								description: `${method} denied`,
							})
						);
						const fixture = yield* setup({
							filesystem: {
								...fs,
								rename: (from, to) => (fail && method === "rename" ? failure : fs.rename(from, to)),
								open: (path, options) =>
									fs.open(path, options).pipe(
										Effect.map((handle) => {
											const sync = handle.sync;
											return Object.defineProperty(handle, "sync", {
												value: Effect.suspend(() => (fail && method === "sync" ? failure : sync)),
											});
										})
									),
							},
						});
						fail = true;
						expect(yield* fixture.save(operation)).toMatchObject({
							status: "rejected",
							message: expect.stringContaining(`${method} denied`),
						});
						expect(yield* fs.readFileString(fixture.todoPath)).toBe("First\r\nLast");
						expect(yield* readConfirmation(fixture.session)).toEqual(fixture.confirmed);
						expect((yield* fs.readDirectory(fixture.directory)).sort()).toEqual([
							"todo.txt",
							"workspaces.json",
						]);
						fail = false;
						const outcome = yield* fixture.save(operation);
						expect(outcome.status).toBe("applied");
						if (outcome.status !== "applied") throw Error(outcome.message);
						expect(yield* fs.readFileString(fixture.todoPath)).toBe(
							operation === "createTodo" ? "First\r\nLast\r\nAdded" : "Added\r\nLast"
						);
						expect((yield* readConfirmation(fixture.session)).revision).toBe(
							outcome.confirmed.revision
						);
					})
			);
		}

		it.effect(
			`${operation}: interruption during replacement cannot split disk commit and confirmation`,
			() =>
				Effect.gen(function* () {
					const fs = yield* FileSystem;
					let entered!: () => void;
					const replacing = new Promise<void>((resolve) => {
						entered = resolve;
					});
					let release!: () => void;
					const gate = new Promise<void>((resolve) => {
						release = resolve;
					});
					const fixture = yield* setup({
						filesystem: {
							...fs,
							rename: (from, to) =>
								to.endsWith("todo.txt")
									? Effect.promise(async () => {
											entered();
											await gate;
										}).pipe(Effect.andThen(fs.rename(from, to)))
									: fs.rename(from, to),
						},
					});
					const saving = yield* Effect.forkScoped(
						WorkspaceSession.use((session) =>
							operation === "createTodo"
								? session.createTodo(fixture.createRequest)
								: session.editTodo(fixture.editRequest)
						).pipe(Effect.provideContext(fixture.services)),
						{ startImmediately: true }
					);
					yield* Effect.promise(() => replacing);
					const interrupted = yield* Effect.forkChild(Fiber.interrupt(saving), {
						startImmediately: true,
					});
					release();
					yield* Fiber.join(interrupted);
					const confirmed = yield* readConfirmation(fixture.session);
					expect(confirmed.revision).toBeGreaterThan(fixture.confirmed.revision);
					expect(confirmed.session).toMatchObject({
						status: "ready",
						todo_file: {
							items:
								operation === "createTodo"
									? [{ raw: "First" }, { raw: "Last" }, { raw: "Added" }]
									: [{ raw: "Added" }, { raw: "Last" }],
						},
					});
					expect(yield* fs.readFileString(fixture.todoPath)).toBe(
						operation === "createTodo" ? "First\r\nLast\r\nAdded" : "Added\r\nLast"
					);
					expect((yield* fs.readDirectory(fixture.directory)).sort()).toEqual([
						"todo.txt",
						"workspaces.json",
					]);
				})
		);
	}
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
			const initial = "\uFEFF(A) First\n2026-13-01 Skipped\r\nLast";
			const fixture = yield* setup({ initial: "\uFEFF(A) First", identity: fixedDate });
			const { fs, todoPath, session } = fixture;
			yield* fs.writeFileString(todoPath, initial);
			const refreshed = yield* session.refreshSession({});
			const target = { ...fixture.target, revision: refreshed.revision };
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
				"\uFEFF2026-13-01 Skipped\r\nLast\n2030-01-02 Buy  milk +Home"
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

	for (const operation of ["appendTodoLine", "setTodoCompletion"] as const)
		it.effect(`${operation}: an external save just before rename conflicts and is kept`, () =>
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
				const outcome =
					operation === "appendTodoLine"
						? yield* fixture.session.appendTodoLine({ ...fixture.target, raw: "Added" })
						: yield* fixture.session.setTodoCompletion({
								...fixture.target,
								lineNumber: 1,
								expectedRaw: "First",
								completed: true,
							});
				expect(outcome).toMatchObject({
					status: "conflict",
					confirmed: { todo_file: { items: [{ raw: "First" }, { raw: "External" }] } },
				});
				expect(yield* fs.readFileString(fixture.todoPath)).toBe("First\r\nExternal");
				expect((yield* fs.readDirectory(fixture.directory)).sort()).toEqual([
					"todo.txt",
					"workspaces.json",
				]);
			})
		);
});
