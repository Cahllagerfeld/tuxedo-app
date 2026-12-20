import { Context, Data, Effect, Layer, Queue, Stream } from "effect";
import {
	confirmedSessionSchema,
	todoFileChangeEvent,
	type ConfirmedSession,
	type DesktopAPI,
	type TodoFileChange,
	type TodoFileObservation,
} from "@tuxedo/contracts";

/** A desktop request that was rejected, failed in transport or returned an invalid response. */
export class DesktopError extends Data.TaggedError("DesktopError")<{
	readonly operation: string;
	readonly message: string;
}> {}

/**
 * `Listening` arrives once the change listener is installed, before any
 * `Changed`. Readers wait for it so no change can slip between their first
 * read and the subscription.
 */
export type ObservationSignal =
	{ readonly _tag: "Listening" } | { readonly _tag: "Changed"; readonly change: TodoFileChange };

/** The part of the preload bridge this renderer phase uses. */
export type DesktopBridge = Pick<DesktopAPI, "readSession"> & TodoFileObservation;

const describe = (error: unknown) =>
	error instanceof Error && error.message.trim() !== "" ? error.message : String(error);

/**
 * The renderer's only path to main. Responses and events are validated again
 * here with the shared contracts: the bridge is a structured-clone boundary,
 * and an invalid payload must become a typed failure rather than a display.
 */
export class Desktop extends Context.Service<
	Desktop,
	{
		readonly readSession: Effect.Effect<ConfirmedSession, DesktopError>;
		readonly observeTodoFiles: Stream.Stream<ObservationSignal>;
	}
>()("tuxedo/renderer/Desktop") {
	static readonly fromBridge = (bridge: DesktopBridge) =>
		Layer.succeed(
			Desktop,
			Desktop.of({
				readSession: Effect.tryPromise({
					try: () => bridge.readSession({}),
					catch: (error) =>
						new DesktopError({ operation: "readSession", message: describe(error) }),
				}).pipe(
					Effect.flatMap((response) =>
						Effect.try({
							try: () => confirmedSessionSchema.parse(response),
							catch: (error) =>
								new DesktopError({
									operation: "readSession",
									message: `Invalid desktop response: ${describe(error)}`,
								}),
						})
					)
				),
				observeTodoFiles: Stream.callback<ObservationSignal>((queue) =>
					Effect.acquireRelease(
						Effect.sync(() => {
							const remove = bridge.onTodoFileChanged((payload) => {
								const parsed = todoFileChangeEvent.payload.safeParse(payload);
								if (parsed.success)
									Queue.offerUnsafe(queue, { _tag: "Changed", change: parsed.data });
							});
							Queue.offerUnsafe(queue, { _tag: "Listening" });
							return remove;
						}),
						(remove) => Effect.sync(remove)
					)
				),
			})
		);

	/** The preload bridge of this window. Read when the Layer is built, not on import. */
	static readonly layer = Layer.unwrap(Effect.sync(() => Desktop.fromBridge(window.desktop)));
}
