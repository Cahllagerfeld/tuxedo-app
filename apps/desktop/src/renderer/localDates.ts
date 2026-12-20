import { Clock, Effect, Queue, Stream } from "effect";
import { Query } from "effect/ui";
import { HtmlSubscription } from "effect/ui/html";
import { localToday } from "#lib/modules/todo/domain/todo-due.ts";

const today = Effect.map(Clock.currentTimeMillis, (millis) => localToday(new Date(millis)));

const untilMidnight = Effect.map(Clock.currentTimeMillis, (millis) => {
	const now = new Date(millis);
	return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - millis;
});

// Timers stall while the computer sleeps, so the window regaining focus, visibility or the network
// stands in for a resume event and restarts the midnight timer.
const resumes = Stream.callback<void>((queue) =>
	Effect.gen(function* () {
		const visibility = yield* Query.Visibility;
		const connectivity = yield* Query.Connectivity;
		const events = yield* HtmlSubscription.GlobalEvents;
		const resume = () => Queue.offerUnsafe(queue, undefined);
		const returned = (value: boolean) => {
			if (value) resume();
		};
		yield* Effect.acquireRelease(
			Effect.sync(() => [
				visibility.subscribe(returned),
				connectivity.subscribe(returned),
				events.listen("window", "focus", { capture: false }, resume),
			]),
			(release) => Effect.sync(() => release.forEach((remove) => remove()))
		);
	})
);

/** The local calendar date whenever it differs from the last one seen, without polling. */
export const localDates: Stream.Stream<string> = Stream.concat(
	Stream.succeed(undefined),
	resumes
).pipe(
	Stream.switchMap(() =>
		Stream.concat(
			Stream.fromEffect(today),
			Stream.fromEffectRepeat(Effect.andThen(Effect.flatMap(untilMidnight, Effect.sleep), today))
		)
	),
	Stream.changes,
	Stream.drop(1)
);
