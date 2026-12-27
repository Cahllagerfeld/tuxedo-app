import { expect, layer } from "@effect/vitest";
import { Effect, Queue, Stream } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";

import type { ConfirmedSession, DesktopRequest } from "@tuxedo/contracts";

import { DesktopError } from "../Desktop";
import { confirmed, item, workspaceId } from "../testing/session";
import { QuickAddHost } from "./QuickAddHost";
import { QuickAddPanel } from "./QuickAddPanel";

const session = confirmed(3, [{ ...item(1, "Plan +Launch", false), projects: ["Launch"] }]);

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

				const catalogue = { version: 1 as const, active_workspace_id: null, workspaces: [] };
				yield* Queue.offer(opened, {
					...session,
					revision: 5,
					session: { status: "empty", catalogue, warning: null },
				});
				yield* play.expect(Locator.text("Adds to Work")).toBeAbsent();
				yield* play.press("Enter");
				yield* play.expect(field).toHaveValue("Call Sam +Launch");
				expect(requests).toHaveLength(2);
				yield* play.press("Escape");
				yield* play.expect(field).toHaveValue("");
				expect(dismissed).toBe(1);
				yield* play.press("Escape");
				expect(dismissed).toBe(2);
			}).pipe(Effect.provideService(QuickAddHost, host));
		})
	);
});
