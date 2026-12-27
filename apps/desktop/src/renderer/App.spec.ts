import { expect, layer } from "@effect/vitest";
import { Deferred, Effect, Queue, Stream } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";

import type { ConfirmedSession, DesktopRequest } from "@tuxedo/contracts";
import type { TodoItem } from "@tuxedo/contracts/todo";

import { App } from "./App";
import { Desktop, DesktopError, type ObservationSignal } from "./Desktop";

const scope = "6f1c2c1e-3a4b-4c5d-8e6f-7a8b9c0d1e2f";
const workspaceId = "0b9c8d7e-6f5a-4b3c-9d2e-1f0a9b8c7d6e";
const path = "/tmp/work.txt";

const item = (line_number: number, raw: string, completed: boolean): TodoItem => {
	const description = raw.replace(/^x \d{4}-\d{2}-\d{2} /, "");
	return {
		line_number,
		raw,
		completed,
		priority: null,
		creation_date: null,
		completion_date: completed ? "2026-12-20" : null,
		description,
		edit: { description, metadata: [] },
		projects: [],
		contexts: [],
		metadata: {},
	};
};

const confirmed = (revision: number, items: Array<TodoItem>): ConfirmedSession => ({
	scope,
	revision,
	session: {
		status: "ready",
		catalogue: {
			version: 1,
			active_workspace_id: workspaceId,
			workspaces: [
				{
					id: workspaceId,
					name: "Work",
					color: "blue",
					todo_path: path,
					created_at: "2026-12-01T09:00:00Z",
				},
			],
		},
		todo_file: { path, items, skipped: [] },
	},
});

const callSam = HtmlLocator.role("checkbox", { name: "Call Sam" });

const unused = (operation: string) => () => Effect.die(`${operation} is not part of this test`);

const stubDesktop = (overrides: Partial<Desktop["Service"]>) =>
	Desktop.of({
		readSession: Effect.die("readSession is not part of this test"),
		refreshSession: Effect.die("refreshSession is not part of this test"),
		setTodoCompletion: unused("setTodoCompletion"),
		appendTodoLine: unused("appendTodoLine"),
		editTodoLine: unused("editTodoLine"),
		bulkSetTodoCompletion: unused("bulkSetTodoCompletion"),
		deleteTodo: unused("deleteTodo"),
		bulkDeleteTodos: unused("bulkDeleteTodos"),
		reorderTodo: unused("reorderTodo"),
		undoTodo: unused("undoTodo"),
		switchWorkspace: unused("switchWorkspace"),
		createWorkspace: unused("createWorkspace"),
		deleteWorkspace: unused("deleteWorkspace"),
		editWorkspace: unused("editWorkspace"),
		locateTodoFile: unused("locateTodoFile"),
		suggestTodoFile: unused("suggestTodoFile"),
		setWorkspaceSortOrder: unused("setWorkspaceSortOrder"),
		setWorkspaceShowDeferred: unused("setWorkspaceShowDeferred"),
		readSavedViews: (request) =>
			request.workspaceId === workspaceId
				? Effect.succeed({ status: "applied", workspaceId, views: [] })
				: Effect.die(`No saved views for ${request.workspaceId}`),
		saveView: unused("saveView"),
		deleteView: unused("deleteView"),
		selectTodoFile: unused("selectTodoFile"),
		selectNewTodoFile: unused("selectNewTodoFile"),
		observeTodoFiles: Stream.succeed<ObservationSignal>({ _tag: "Listening" }),
		...overrides,
	});

layer(TestHost.layer(), { buildPerTest: true })("App", (it) => {
	it.effect("recovers a lost completion reply by refreshing once, never rewriting", () =>
		Effect.gen(function* () {
			const changes = yield* Queue.unbounded<ObservationSignal>();
			const reply = yield* Deferred.make<void>();
			const writes: Array<DesktopRequest<"setTodoCompletion">> = [];
			const reads = { read: 0, refresh: 0 };
			let disk = confirmed(0, [item(1, "Call Sam", false)]);
			const desktop = stubDesktop({
				readSession: Effect.sync(() => (reads.read++, disk)),
				refreshSession: Effect.sync(() => (reads.refresh++, disk)),
				setTodoCompletion: (request) =>
					Effect.gen(function* () {
						writes.push(request);
						yield* Deferred.await(reply);
						return yield* new DesktopError({
							operation: "setTodoCompletion",
							message: "The reply was lost",
						});
					}),
				observeTodoFiles: Stream.concat(
					Stream.succeed<ObservationSignal>({ _tag: "Listening" }),
					Stream.fromQueue(changes)
				),
			});

			yield* Effect.gen(function* () {
				const play = yield* HtmlPlay.make(App, { today: "2026-12-20" });
				yield* play.expect(callSam).toBeChecked(false);

				yield* play.click(callSam);
				expect(writes).toEqual([
					{
						scope,
						revision: 0,
						workspaceId,
						lineNumber: 1,
						expectedRaw: "Call Sam",
						completed: true,
					},
				]);

				disk = confirmed(2, [
					item(1, "x 2026-12-20 Call Sam", true),
					item(2, "Water plants", false),
				]);
				yield* Queue.offer(changes, {
					_tag: "Changed",
					change: { scope, revision: 2, workspaceId, todoPath: path },
				});
				yield* play.expect(callSam).toBeChecked(false);
				expect(reads).toEqual({ read: 1, refresh: 0 });

				yield* Deferred.succeed(reply, undefined);
				yield* play.expect(callSam).toBeChecked();
				yield* play.expect(Locator.text("Water plants")).toExist();
				expect(reads).toEqual({ read: 1, refresh: 1 });
				expect(writes).toHaveLength(1);
			}).pipe(Effect.provideService(Desktop, desktop));
		})
	);

	it.effect(
		"keeps the first Todo item's text after a refusal, then opens the List it created",
		() =>
			Effect.gen(function* () {
				const empty: ConfirmedSession = {
					scope,
					revision: 0,
					session: {
						status: "empty",
						catalogue: { version: 1, active_workspace_id: null, workspaces: [] },
						warning: null,
					},
				};
				const file = { todoPath: path, creationToken: "3f1c2c1e-3a4b-4c5d-8e6f-7a8b9c0d1e2f" };
				const requests: Array<DesktopRequest<"createWorkspace">> = [];
				const desktop = stubDesktop({
					readSession: Effect.succeed(empty),
					suggestTodoFile: () => Effect.succeed({ ...file, existing: null }),
					createWorkspace: (request) =>
						Effect.sync(() => {
							requests.push(request);
							return requests.length === 1
								? { status: "rejected", message: "The disk is full" }
								: { status: "applied", confirmed: confirmed(1, [item(1, "Call Sam", false)]) };
						}),
				});
				yield* Effect.gen(function* () {
					const play = yield* HtmlPlay.make(App, { today: "2026-12-20" });
					const quickAdd = HtmlLocator.role("textbox", { name: "Add a Todo item" });
					const add = HtmlLocator.role("button", { name: "Add" });
					yield* play.expect(Locator.text(path)).toExist();
					yield* play.type(quickAdd, "Call Sam");
					yield* play.click(add);
					yield* play.expect(Locator.text("The disk is full")).toExist();
					yield* play.expect(quickAdd).toHaveValue("Call Sam");

					yield* play.click(add);
					yield* play.expect(callSam).toBeChecked(false);
					yield* play.expect(quickAdd).toHaveValue("");
					expect(requests).toEqual([
						{ ...file, firstLine: "Call Sam" },
						{ ...file, firstLine: "Call Sam" },
					]);
				}).pipe(Effect.provideService(Desktop, desktop));
			})
	);

	it.effect("opens a Todo item's details from a click on its row, without toggling it", () =>
		Effect.gen(function* () {
			const disk = confirmed(0, [item(1, "Call Sam", false)]);
			const toggles: Array<DesktopRequest<"setTodoCompletion">> = [];
			const desktop = stubDesktop({
				readSession: Effect.succeed(disk),
				refreshSession: Effect.succeed(disk),
				setTodoCompletion: (request) => (toggles.push(request), unused("setTodoCompletion")()),
			});
			yield* Effect.gen(function* () {
				const play = yield* HtmlPlay.make(App, { today: "2026-12-20" });
				const details = HtmlLocator.role("heading", { name: "Call Sam" });
				yield* play.expect(details).toBeAbsent();

				yield* play.click(Locator.text("Call Sam"));
				yield* play.expect(details).toExist();
				yield* play.expect(callSam).toBeChecked(false);
				expect(toggles).toEqual([]);
			}).pipe(Effect.provideService(Desktop, desktop));
		})
	);
});
