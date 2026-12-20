import { Context, Effect, Layer } from "effect";
import { Subscription } from "effect/ui";
import type { DraftStatus, DraftStatusReporting } from "@tuxedo/contracts";

type DraftGuardHost = { readonly hold: (status: DraftStatus) => () => void };

const DraftGuardHost = Context.Reference<DraftGuardHost>("tuxedo/renderer/DraftGuardHost", {
	defaultValue: () => ({ hold: () => () => {} }),
});

// A direct Subscription detaches the old status and attaches the new one synchronously, so
// beforeunload and the coalesced report never observe a clean gap between two draft states.
export const draftGuard = (status: DraftStatus): Subscription.Subscription<never> =>
	Subscription.direct<DraftStatus, never>("tuxedo/draft-guard", status, status, (context) =>
		Context.get(context, DraftGuardHost).hold(status)
	);

export const draftGuardLayer = (target: Window, bridge: DraftStatusReporting) =>
	Layer.effect(
		DraftGuardHost,
		Effect.acquireRelease(
			Effect.sync(() => {
				let status: DraftStatus = "clean";
				let reported: DraftStatus = "clean";
				let holder: object | undefined;
				let flushing = false;
				const report = () => {
					if (flushing) return;
					flushing = true;
					queueMicrotask(() => {
						flushing = false;
						if (status === reported) return;
						reported = status;
						bridge.reportDraftStatus(status);
					});
				};
				const block = (event: BeforeUnloadEvent) => {
					if (status !== "clean") event.preventDefault();
				};
				target.addEventListener("beforeunload", block);
				const host: DraftGuardHost = {
					hold: (next) => {
						const token = {};
						holder = token;
						status = next;
						report();
						return () => {
							if (holder !== token) return;
							holder = undefined;
							status = "clean";
							report();
						};
					},
				};
				return { host, remove: () => target.removeEventListener("beforeunload", block) };
			}),
			({ remove }) => Effect.sync(remove)
		).pipe(Effect.map(({ host }) => host))
	);
