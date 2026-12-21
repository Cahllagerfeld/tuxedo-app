import { describe, expect, it as test, layer } from "@effect/vitest";
import { Deferred, Effect, Queue, Stream } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";

import type { ConfirmedSession, DesktopRequest } from "@tuxedo/contracts";
import type { TodoItem } from "@tuxedo/contracts/todo";

import { App } from "./App";
import { Desktop, DesktopError, type ObservationSignal } from "./Desktop";
import { EditorAction } from "./editor/state";
import { changedEditor, settleDraft, type EditorModel } from "./editor/transitions";
import { changeReader, projectReader } from "./reader/projection";
import { initialReader, ReaderAction, targetOf, type ReaderState } from "./reader/state";
import { initialSession, isReady } from "./session/state";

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

	it.effect("chooses Today from the keyboard while a Quick add draft is being typed", () =>
		Effect.gen(function* () {
			const disk = confirmed(0, [item(1, "Call Sam", false)]);
			const added: Array<string> = [];
			const desktop = stubDesktop({
				readSession: Effect.succeed(disk),
				refreshSession: Effect.succeed(disk),
				appendTodoLine: ({ raw }) => (added.push(raw), Effect.never),
			});
			yield* Effect.gen(function* () {
				const play = yield* HtmlPlay.make(App, { today: "2026-12-21" });
				const quickAdd = HtmlLocator.label("Add a Todo item");
				yield* play.focus(quickAdd);
				yield* play.type(quickAdd, "Water plants");

				yield* play.press("1", { meta: true });
				yield* play.expect(callSam).toBeAbsent();
				yield* play.press("Enter");
				expect(added).toEqual(["Water plants"]);
			}).pipe(Effect.provideService(Desktop, desktop));
		})
	);
});

describe("Today", () => {
	const today = "2026-12-20";
	const entry = (line: number, raw: string, fields: Partial<TodoItem>): TodoItem => ({
		...item(line, raw, false),
		...fields,
	});
	const past = "2026-12-01";
	const future = "2026-12-24";
	const items = [
		entry(1, "Shown, due later", { metadata: { t: past, due: future } }),
		entry(2, "Due today", { metadata: { due: today } }),
		entry(3, "Shown today, B", { priority: "B", metadata: { t: today } }),
		entry(4, "Overdue", { metadata: { due: past } }),
		entry(5, "Overdue, B", { priority: "B", metadata: { due: "2026-11-01" } }),
		entry(6, "Overdue, A", { priority: "A", projects: ["home"], metadata: { due: past } }),
		entry(7, "Overdue again", { metadata: { due: "2026-11-01" } }),
		entry(8, "Due today, invalid t", { priority: "C", metadata: { due: today, t: "soon" } }),
		entry(9, "Shown, invalid due", { metadata: { t: past, due: "2026-02-30" } }),
		entry(10, "Overdue but deferred", { metadata: { due: past, t: future } }),
		entry(11, "Upcoming", { projects: ["work"], metadata: { due: future } }),
		entry(12, "Invalid dates", { metadata: { due: "0000", t: "soon" } }),
		entry(13, "Completed", { completed: true, metadata: { due: past, t: past } }),
	];
	const inToday: ReaderState = {
		...initialReader,
		filters: { ...initialReader.filters, status: "today" },
	};

	const shownWith = (
		preferences: { sort_order?: "file" | "due"; show_deferred?: boolean },
		todoItems = items
	) => {
		const shown = confirmed(1, todoItems);
		if (!isReady(shown)) throw new Error("Expected a ready session");
		const { catalogue } = shown.session;
		const workspaces = catalogue.workspaces.map((saved) => ({ ...saved, ...preferences }));
		return { ...shown, session: { ...shown.session, catalogue: { ...catalogue, workspaces } } };
	};
	const model = (shown: ConfirmedSession, reader: ReaderState): EditorModel => ({
		...initialSession,
		shown,
		listening: true,
		draft: null,
		reader,
		today,
	});

	test("has fixed membership and order whatever the saved preferences", () => {
		const shown = shownWith({ sort_order: "due", show_deferred: true });
		const reader = projectReader(shown.session, today, inToday);
		expect(reader.visible.map((todo) => todo.line_number)).toEqual([6, 5, 4, 7, 8, 2, 3, 1, 9]);
		expect(reader).toMatchObject({
			counts: { today: 9 },
			showDeferred: false,
			hiddenDeferred: 0,
			facets: { projects: ["home"] },
		});
	});

	test("drops the Due date filter and facets that Today does not have", () => {
		const filters = { ...initialReader.filters, project: "work", due: "upcoming" as const };
		const change = (state: ReaderState, action: ReaderAction) =>
			changeReader(state, action, items, today);
		const entered = change(
			{ ...initialReader, filters },
			ReaderAction.ChoseStatus({ status: "today" })
		);
		expect(entered.filters).toEqual(inToday.filters);
		expect(change(entered, ReaderAction.ToggledDue({ due: "overdue" })).filters.due).toBeNull();
	});

	test("refuses a reorder while file sort is saved", () => {
		const shown = shownWith({ sort_order: "file" });
		// Line 4 follows line 5 in Today, and line 3 in the file.
		const move = EditorAction.Moved({ target: targetOf(items[3]), direction: "up" });
		expect(changedEditor(model(shown, inToday), move).commands).toEqual([]);
		expect(changedEditor(model(shown, initialReader), move).commands).toHaveLength(1);
	});

	test("does not suggest Show deferred for a deferred item added in Today", () => {
		const added = entry(1, "Water plants", { metadata: { t: future } });
		const shown = shownWith({}, [added]);
		const draft = {
			target: null,
			text: added.raw,
			error: null,
			detached: false,
			source: { scope, revision: 0, workspaceId, path },
			submitted: 1,
			completion: null,
			scroll: 0,
		};
		const reply = {
			status: "applied" as const,
			confirmed: {
				scope,
				revision: 1,
				workspaceId,
				todo_file: shown.session.todo_file,
			},
		};
		expect(settleDraft({ ...model(shown, inToday), draft }, 1, reply).notice).toBe(
			"Added to work.txt. It is not in Today."
		);
	});
});
