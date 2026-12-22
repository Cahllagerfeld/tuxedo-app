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

	it.effect("keeps the draft until the switch it was discarded for can start", () =>
		Effect.gen(function* () {
			const otherId = "1b9c8d7e-6f5a-4b3c-9d2e-1f0a9b8c7d6e";
			const withOther = (revision: number): ConfirmedSession => {
				const base = confirmed(revision, [item(1, "Call Sam", false)]);
				if (base.session.status !== "ready") return base;
				const { catalogue } = base.session;
				const other = {
					id: otherId,
					name: "Errands",
					color: "red" as const,
					todo_path: "/tmp/errands.txt",
					created_at: "2026-12-02T09:00:00Z",
				};
				return {
					...base,
					session: {
						...base.session,
						catalogue: { ...catalogue, workspaces: [...catalogue.workspaces, other] },
					},
				};
			};
			const changes = yield* Queue.unbounded<ObservationSignal>();
			const rereading = yield* Deferred.make<void>();
			const release = yield* Deferred.make<void>();
			const switches: Array<DesktopRequest<"switchWorkspace">> = [];
			let reads = 0;
			const desktop = stubDesktop({
				readSession: Effect.suspend(() =>
					reads++ === 0
						? Effect.succeed(withOther(0))
						: Deferred.succeed(rereading, undefined).pipe(
								Effect.andThen(Deferred.await(release)),
								Effect.as(withOther(1))
							)
				),
				switchWorkspace: (request) => Effect.suspend(() => (switches.push(request), Effect.never)),
				observeTodoFiles: Stream.concat(
					Stream.succeed<ObservationSignal>({ _tag: "Listening" }),
					Stream.fromQueue(changes)
				),
			});
			yield* Effect.gen(function* () {
				const play = yield* HtmlPlay.make(App, { today: "2026-12-20" });
				const quickAdd = HtmlLocator.placeholder("Add a Todo item…");
				const discard = HtmlLocator.role("button", { name: "Discard and continue" });
				yield* play.type(quickAdd, "Unsaved");
				yield* play.click(Locator.attr("id", "workspace-switcher-sidebar"));
				yield* play.click(HtmlLocator.role("menuitem", { name: /^Errands/ }));
				yield* play.expect(discard).toExist();

				yield* Queue.offer(changes, {
					_tag: "Changed",
					change: { scope, revision: 1, workspaceId, todoPath: path },
				});
				yield* Deferred.await(rereading);
				yield* play.expect(discard).toBeDisabled();

				yield* Deferred.succeed(release, undefined);
				yield* play.expect(discard).toBeDisabled(false);
				yield* play.click(discard);
				yield* play.expect(discard).toBeAbsent();
				expect(switches).toEqual([{ workspaceId: otherId }]);
			}).pipe(Effect.provideService(Desktop, desktop));
		})
	);
});
