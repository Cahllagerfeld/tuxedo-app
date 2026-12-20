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
 * A lost, refused, late or invalid reply. A write may still have committed, so recover through a
 * read and never resubmit. Rejections and conflicts arrive as `status` outcomes instead.
 */
export class DesktopError extends Data.TaggedError("DesktopError")<{
	readonly operation: string;
	readonly message: string;
}> {}

/** `Listening` precedes any `Changed`, so a read started after it cannot miss a change. */
export type ObservationSignal =
	{ readonly _tag: "Listening" } | { readonly _tag: "Changed"; readonly change: TodoFileChange };

type Operation = "readSession" | "refreshSession" | "setTodoCompletion" | "undoTodo";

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

/** Revalidates replies and events, so an invalid payload is never displayed. */
export class Desktop extends Context.Service<
	Desktop,
	{
		readonly readSession: Effect.Effect<ConfirmedSession, DesktopError>;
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

	/** Reads `window.desktop` when the Layer is built, not on import. */
	static readonly layer = Layer.unwrap(Effect.sync(() => Desktop.fromBridge(window.desktop)));
}
