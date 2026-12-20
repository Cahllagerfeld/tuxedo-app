import { Clock, Effect, Queue, Stream } from "effect";
import { Query } from "effect/ui";

import { SystemResumes } from "./Desktop";

export const localToday = (date = new Date()): string =>
	`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

const today = Effect.map(Clock.currentTimeMillis, (millis) => localToday(new Date(millis)));

const untilMidnight = Effect.map(Clock.currentTimeMillis, (millis) => {
	const now = new Date(millis);
	return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - millis;
});

// Timers stall during sleep and are throttled while hidden, so resume and showing recheck the date.
const resumes = Stream.unwrap(
	Effect.gen(function* () {
		const visibility = yield* Query.Visibility;
		const shown = Stream.callback<void>((queue) =>
			Effect.acquireRelease(
				Effect.sync(() =>
					visibility.subscribe((visible) => {
						if (visible) Queue.offerUnsafe(queue, undefined);
					})
				),
				(remove) => Effect.sync(remove)
			)
		);
		return Stream.merge(yield* SystemResumes, shown);
	})
);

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
