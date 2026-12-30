import { describe, expect, it as test, layer } from "@effect/vitest";
import { Deferred, Effect, Queue, Stream } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";

import type { ConfirmedSession, DesktopRequest } from "@tuxedo/contracts";
import type { TodoItem } from "@tuxedo/contracts/todo";

import { App } from "./App";
import { Desktop, DesktopError, type ObservationSignal } from "./Desktop";
import { EditorAction } from "./editor/state";
import {
	changedEditor,
	completionOf,
	noticeAfter,
	settleDraft,
	type EditorModel,
} from "./editor/transitions";
import { changeReader, projectReader, reconcileReader } from "./reader/projection";
import {
	BuiltInPlace,
	initialReader,
	openPlace,
	Place,
	placeFilters,
	ReaderAction,
	targetOf,
	updateReader,
	type ReaderState,
} from "./reader/state";
import { initialSession } from "./session/state";
import { confirmed, item, path, scope, workspaceId } from "./testing/session";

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
				yield* play.expect(callSam).toBeAbsent();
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

	it.effect("chooses Today from the keyboard while a Quick add draft is being typed", () =>
		Effect.gen(function* () {
			const added: Array<string> = [];
			const desktop = stubDesktop({
				readSession: Effect.succeed(confirmed(0, [item(1, "Call Sam", false)])),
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
				expect(added).toEqual(["Water plants due:2026-12-21"]);
			}).pipe(Effect.provideService(Desktop, desktop));
		})
	);
});

const today = "2026-12-20";
const entry = (line: number, raw: string, fields: Partial<TodoItem>): TodoItem => ({
	...item(line, raw, false),
	...fields,
});
const at = (place: Place): ReaderState =>
	updateReader(initialReader, ReaderAction.WentTo({ place }));

describe("Places", () => {
	const work = { projects: ["work"], contexts: ["desk"] };
	const items = [
		entry(1, "Later", { ...work, metadata: { due: "2026-12-30" } }),
		entry(2, "Sooner", { metadata: { due: "2026-12-24" } }),
		entry(3, "Deferred", { ...work, metadata: { due: "2026-12-24", t: "2026-12-23" } }),
		entry(4, "Done", { ...work, completed: true }),
		entry(5, "Done at home", { projects: ["home"], completed: true }),
	];
	const { session } = confirmed(1, items);
	const project = Place.Project({ project: "work" });
	const lines = (state: ReaderState) =>
		projectReader(session, today, state).visible.map((todo) => todo.line_number);

	test("lists what the sidebar counts, with Upcoming by Due date", () => {
		expect(lines(at(Place.BuiltIn({ name: "upcoming" })))).toEqual([2, 1]);
		expect(lines(at(project))).toEqual([1]);
		const reader = projectReader(session, today, initialReader);
		expect(reader.projects).toEqual([{ value: "work", count: 1 }]);
		for (const name of BuiltInPlace.literals) {
			const place = Place.BuiltIn({ name });
			expect(reader.countFor(placeFilters(place))).toBe(lines(at(place)).length);
		}
	});

	test("clears filters back to the place, and drops them on the way to another", () => {
		const narrow = ReaderAction.ToggledContext({ context: "desk" });
		const narrowed = changeReader(at(project), narrow, items, today);
		expect(projectReader(session, today, narrowed).narrowed).toBe(true);
		const cleared = changeReader(narrowed, ReaderAction.ClearedFilters(), items, today);
		expect(cleared).toEqual(at(project));
		const left = changeReader(narrowed, ReaderAction.WentTo({ place: openPlace }), items, today);
		expect(left).toEqual(initialReader);
	});

	test("stays in a Project after its last open item, until the file no longer names it", () => {
		const finished = items.filter((todo) => todo.completed);
		const kept = reconcileReader(at(project), finished, today);
		expect(kept).toEqual(at(project));
		const { projects } = projectReader(confirmed(2, finished).session, today, kept);
		expect(projects).toEqual([{ value: "work", count: 0 }]);
		expect(reconcileReader(kept, [items[4]], today)).toEqual(initialReader);
	});
});

describe("Quick add", () => {
	test("Enter takes a partial date or a chosen tag, and saves a full date or a typed tag", () => {
		const items = [entry(1, "Call Sam", { projects: ["Launch", "Later"] })];
		const typed = (text: string): EditorModel => {
			const model: EditorModel = {
				...initialSession,
				shown: confirmed(1, items),
				listening: true,
				draft: null,
				reader: initialReader,
				today,
			};
			return changedEditor(model, EditorAction.ChangedText({ text, caret: text.length })).state;
		};
		const accepts = (model: EditorModel) => completionOf(model).enterAccepts;
		for (const partial of ["Pay due:", "Pay due:tom", "Pay t:3d"])
			expect(accepts(typed(partial)), partial).toBe(true);
		for (const whole of [`Pay due:${today}`, "Pay due:soon", "Pay +La", "Pay"])
			expect(accepts(typed(whole)), whole).toBe(false);
		const chosen = changedEditor(
			typed("Pay +La"),
			EditorAction.HighlightedSuggestion({ index: 1 })
		).state;
		expect(accepts(chosen)).toBe(true);
	});

	test("adds what the line needs to belong to its List", () => {
		const items = [entry(1, "Call Sam", { projects: ["work"], contexts: ["desk"] })];
		const narrowed = changeReader(
			at(Place.Project({ project: "work" })),
			ReaderAction.ToggledContext({ context: "desk" }),
			items,
			today
		);
		const sent = (reader: ReaderState, text: string) => {
			const model: EditorModel = {
				...initialSession,
				shown: confirmed(1, items),
				listening: true,
				draft: null,
				reader,
				today,
			};
			const typed = changedEditor(model, EditorAction.ChangedText({ text, caret: null })).state;
			return changedEditor(typed, EditorAction.Submitted()).state.pending;
		};
		const raw = (line: string) => ({ request: { raw: line } });
		expect(sent(narrowed, "Water plants ")).toMatchObject(raw("Water plants +work @desk"));
		expect(sent(narrowed, "Water @desk plants")).toMatchObject(raw("Water @desk plants +work"));
		expect(sent(initialReader, "Water plants")).toMatchObject(raw("Water plants"));
		expect(sent(narrowed, "  ")).toBeNull();

		const inToday = at(Place.BuiltIn({ name: "today" }));
		expect(sent(inToday, "Water plants")).toMatchObject(raw(`Water plants due:${today}`));
		for (const dated of ["Water plants due:2026-12-24", "Water plants t:2026-12-24"])
			expect(sent(inToday, dated)).toMatchObject(raw(dated));
	});
});

describe("The notice about a hidden new item", () => {
	const later = entry(1, "Water plants", { metadata: { due: "2026-12-24" } });
	const shown = confirmed(1, [later]);
	const added = settleDraft<EditorModel>(
		{
			...initialSession,
			shown,
			draft: {
				target: null,
				text: later.raw,
				error: null,
				detached: false,
				source: { scope, revision: 0, workspaceId, path },
				submitted: 1,
				completion: null,
				scroll: 0,
			},
			reader: at(Place.BuiltIn({ name: "today" })),
			today,
		},
		1,
		{
			status: "applied",
			confirmed: { scope, revision: 1, workspaceId, todo_file: shown.session.todo_file },
		}
	);
	const after = (model: EditorModel, action: ReaderAction) =>
		noticeAfter(model, changeReader(model.reader, action, [later], today));
	const leave = ReaderAction.WentTo({ place: openPlace });

	test("goes once the List changes, even after another item was added elsewhere", () => {
		const hidden = "Added to work.txt. It is not in Today.";
		expect(added.notice).toBe(hidden);
		expect(after(added, ReaderAction.StartedSelecting())).toBe(hidden);
		expect(after(added, leave)).toBeNull();
		expect(after(added, ReaderAction.UpdatedSearch({ search: "plants" }))).toBeNull();
		const due = entry(2, "Feed cat", { metadata: { due: today } });
		expect(after({ ...added, shown: confirmed(2, [later, due]) }, leave)).toBeNull();
	});

	test("leaves a later notice about something else alone", () => {
		expect(after({ ...added, notice: "The disk is full" }, leave)).toBe("The disk is full");
	});
});

describe("Today", () => {
	const past = "2026-12-01";
	const future = "2026-12-24";
	const items = [
		entry(1, "Shown, due later", { metadata: { t: past, due: future } }),
		entry(2, "Due today", { metadata: { due: today } }),
		entry(3, "Shown today, B", { priority: "B", metadata: { t: today } }),
		entry(4, "Overdue", { metadata: { due: past } }),
		entry(5, "Overdue, B", { priority: "B", metadata: { due: "2026-11-01" } }),
		entry(6, "Overdue, A", { priority: "A", metadata: { due: past } }),
		entry(7, "Overdue again", { metadata: { due: "2026-11-01" } }),
		entry(8, "Overdue but deferred", { metadata: { due: past, t: future } }),
		entry(9, "Upcoming", { projects: ["work"], metadata: { due: future } }),
		entry(10, "Invalid dates", { metadata: { due: "0000", t: "soon" } }),
		entry(11, "Completed", { completed: true, metadata: { due: past, t: past } }),
	];
	const inToday = at(Place.BuiltIn({ name: "today" }));
	const shown = confirmed(1, items);

	test("has fixed membership and order whatever the saved preferences", () => {
		const { session } = confirmed(1, items, { sort_order: "due", show_deferred: true });
		const { visible } = projectReader(session, today, inToday);
		expect(visible.map((todo) => todo.line_number)).toEqual([6, 5, 4, 7, 2, 3, 1]);
	});

	test("refuses a reorder while file sort is saved", () => {
		const model = (reader: ReaderState): EditorModel => ({
			...initialSession,
			shown,
			listening: true,
			draft: null,
			reader,
			today,
		});
		// Line 4 follows line 5 in Today, and line 3 in the file.
		const move = EditorAction.Moved({ target: targetOf(items[3]), direction: "up" });
		expect(changedEditor(model(inToday), move).commands).toEqual([]);
		expect(changedEditor(model(initialReader), move).commands).toHaveLength(1);
	});
});
