import { Context, Data, Effect, Layer, Queue, Stream } from "effect";
import {
	desktopContract,
	todoFileChangeEvent,
	type ConfirmedSession,
	type DesktopAPI,
	type DesktopRequest,
	type DesktopResponse,
	type TodoFileChange,
	type TodoFileObservation,
} from "@tuxedo/contracts";

/**
 * A desktop request that failed in transport, was refused by the bridge, got
 * no reply in time or returned an invalid response. A mutation may still have
 * been committed, so recover through a read and never resubmit it.
 * Application rejections and conflicts are not failures: they arrive as
 * `status` outcomes.
 */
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

type Operation = "readSession" | "refreshSession" | "setTodoCompletion" | "undoTodo";

/** The part of the preload bridge this renderer phase uses. */
export type DesktopBridge = Pick<DesktopAPI, Operation> & TodoFileObservation;

const describe = (error: unknown) =>
	error instanceof Error && error.message.trim() !== "" ? error.message : String(error);

const REPLY_TIMEOUT = "30 seconds";

const call = <K extends Operation>(
	operation: K,
	send: () => Promise<DesktopResponse<K>>
): Effect.Effect<DesktopResponse<K>, DesktopError> =>
	Effect.tryPromise({
		try: send,
		catch: (error) => new DesktopError({ operation, message: describe(error) }),
	}).pipe(
		// A reply that never arrives is a lost reply. Stopping the wait cannot
		// cancel the request in main, so a write may still commit.
		Effect.timeoutOrElse({
			duration: REPLY_TIMEOUT,
			orElse: () =>
				Effect.fail(new DesktopError({ operation, message: `No reply within ${REPLY_TIMEOUT}` })),
		}),
		Effect.flatMap((response) =>
			Effect.try({
				try: () => desktopContract[operation].response.parse(response) as DesktopResponse<K>,
				catch: (error) =>
					new DesktopError({
						operation,
						message: `Invalid desktop response: ${describe(error)}`,
					}),
			})
		)
	);

/**
 * The renderer's only path to main. Responses and events are validated again
 * here with the shared contracts: the bridge is a structured-clone boundary,
 * and an invalid payload must become a typed failure rather than a display.
 */
export class Desktop extends Context.Service<
	Desktop,
	{
		readonly readSession: Effect.Effect<ConfirmedSession, DesktopError>;
		/** Reconciles disk for read-only recovery; unchanged contents keep revision and Undo. */
		readonly refreshSession: Effect.Effect<ConfirmedSession, DesktopError>;
		readonly setTodoCompletion: (
			request: DesktopRequest<"setTodoCompletion">
		) => Effect.Effect<DesktopResponse<"setTodoCompletion">, DesktopError>;
		readonly undoTodo: (
			request: DesktopRequest<"undoTodo">
		) => Effect.Effect<DesktopResponse<"undoTodo">, DesktopError>;
		readonly observeTodoFiles: Stream.Stream<ObservationSignal>;
	}
>()("tuxedo/renderer/Desktop") {
	static readonly fromBridge = (bridge: DesktopBridge) =>
		Layer.succeed(
			Desktop,
			Desktop.of({
				readSession: call("readSession", () => bridge.readSession({})),
				refreshSession: call("refreshSession", () => bridge.refreshSession({})),
				setTodoCompletion: (request) =>
					call("setTodoCompletion", () => bridge.setTodoCompletion(request)),
				undoTodo: (request) => call("undoTodo", () => bridge.undoTodo(request)),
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
