import { expect, layer } from "@effect/vitest";
import { Effect, Queue, Stream } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";

import type { ConfirmedSession, DesktopRequest } from "@tuxedo/contracts";
import type { TodoItem } from "@tuxedo/contracts/todo";

import { DesktopError } from "../Desktop";
import { QuickAddHost } from "./QuickAddHost";
import { QuickAddPanel } from "./QuickAddPanel";

const workspaceId = "0b9c8d7e-6f5a-4b3c-9d2e-1f0a9b8c7d6e";
const path = "/tmp/work.txt";
const session: ConfirmedSession = {
	scope: "6f1c2c1e-3a4b-4c5d-8e6f-7a8b9c0d1e2f",
	revision: 3,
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
		todo_file: {
			path,
			items: [{ line_number: 1, raw: "Plan +Launch", projects: ["Launch"], contexts: [] }].map(
				(item) => item as unknown as TodoItem
			),
			skipped: [],
		},
	},
};

layer(TestHost.layer(), { buildPerTest: true })("Quick add panel", (it) => {
	it.effect("keeps text through refusals, lost replies and clicking away, never resending", () =>
		Effect.gen(function* () {
			const opened = yield* Queue.unbounded<ConfirmedSession>();
			const requests: Array<DesktopRequest<"quickAddLine">> = [];
			let dismissed = 0;
			const host = QuickAddHost.of({
				opened: Stream.fromQueue(opened),
				add: (request) => {
					requests.push(request);
					return requests.length === 1
						? Effect.succeed({ status: "rejected", message: "The disk is full" })
						: Effect.fail(new DesktopError({ operation: "quickAddLine", message: "Lost" }));
				},
				dismiss: Effect.sync(() => {
					dismissed++;
				}),
			});
			yield* Effect.gen(function* () {
				const play = yield* HtmlPlay.make(QuickAddPanel, {});
				const field = HtmlLocator.role("textbox", { name: "Add a Todo item" });
				yield* Queue.offer(opened, session);
				yield* play.expect(Locator.text("Adds to Work")).toExist();

				yield* play.type(field, "Call Sam +Launch");
				yield* play.press("Enter");
				yield* play.expect(Locator.text("The disk is full")).toExist();
				yield* play.press("Enter");
				yield* play
					.expect(
						Locator.text(
							"Tuxedo could not confirm whether this was saved. Check the List before adding it again."
						)
					)
					.toExist();
				expect(requests).toEqual([
					{ workspaceId, raw: "Call Sam +Launch" },
					{ workspaceId, raw: "Call Sam +Launch" },
				]);

				yield* Queue.offer(opened, { ...session, revision: 4 });
				yield* play.expect(field).toHaveValue("Call Sam +Launch");
				expect(dismissed).toBe(0);
				yield* play.press("Escape");
				yield* play.expect(field).toHaveValue("");
				expect(dismissed).toBe(1);
				yield* play.press("Escape");
				expect(dismissed).toBe(2);
			}).pipe(Effect.provideService(QuickAddHost, host));
		})
	);
});
