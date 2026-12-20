import { Context, Data, Effect, Layer, Queue, Stream } from "effect";
import {
	desktopContract,
	todoFileChangeEvent,
	type ConfirmedSession,
	type DesktopRequest,
	type DesktopResponse,
	type TodoFileChange,
	type TodoFileObservation,
} from "@tuxedo/contracts";

/** A write may still have committed, so recover through a read and never resubmit. */
export class DesktopError extends Data.TaggedError("DesktopError")<{
	readonly operation: string;
	readonly message: string;
}> {}

export type ObservationSignal =
	{ readonly _tag: "Listening" } | { readonly _tag: "Changed"; readonly change: TodoFileChange };

type Read = "readSession" | "refreshSession";

type Command =
	| "setTodoCompletion"
	| "undoTodo"
	| "switchWorkspace"
	| "createWorkspace"
	| "deleteWorkspace"
	| "setWorkspaceSortOrder"
	| "setWorkspaceShowDeferred"
	| "readSavedViews"
	| "saveView"
	| "deleteView";

type Picker = "selectTodoFile" | "selectNewTodoFile";

type Operations = {
	readonly [K in Read | Command | Picker]: (
		request: DesktopRequest<K>
	) => Promise<DesktopResponse<K>>;
};

export type DesktopBridge = Operations & TodoFileObservation;

type Call<K extends Command | Picker> = (
	request: DesktopRequest<K>
) => Effect.Effect<DesktopResponse<K>, DesktopError>;

const describe = (error: unknown) =>
	error instanceof Error && error.message.trim() !== "" ? error.message : String(error);

const REPLY_TIMEOUT = "30 seconds";

const send = <K extends Read | Command | Picker>(
	operation: K,
	request: () => Promise<DesktopResponse<K>>
) =>
	Effect.tryPromise({
		try: request,
		catch: (error) => new DesktopError({ operation, message: describe(error) }),
	});

const validated =
	<K extends Read | Command | Picker>(operation: K) =>
	(reply: Effect.Effect<DesktopResponse<K>, DesktopError>) =>
		Effect.flatMap(reply, (response) =>
			Effect.try({
				try: () => desktopContract[operation].response.parse(response) as DesktopResponse<K>,
				catch: (error) =>
					new DesktopError({
						operation,
						message: `Invalid desktop response: ${describe(error)}`,
					}),
			})
		);

const call = <K extends Read | Command>(
	operation: K,
	request: () => Promise<DesktopResponse<K>>
): Effect.Effect<DesktopResponse<K>, DesktopError> =>
	send(operation, request).pipe(
		Effect.timeoutOrElse({
			duration: REPLY_TIMEOUT,
			orElse: () =>
				Effect.fail(new DesktopError({ operation, message: `No reply within ${REPLY_TIMEOUT}` })),
		}),
		validated(operation)
	);

export class Desktop extends Context.Service<
	Desktop,
	{
		readonly readSession: Effect.Effect<ConfirmedSession, DesktopError>;
		readonly refreshSession: Effect.Effect<ConfirmedSession, DesktopError>;
		readonly observeTodoFiles: Stream.Stream<ObservationSignal>;
	} & { readonly [K in Command | Picker]: Call<K> }
>()("tuxedo/renderer/Desktop") {
	static readonly fromBridge = (bridge: DesktopBridge) =>
		Layer.sync(Desktop, () => {
			const operations: Operations = bridge;
			const command =
				<K extends Command>(operation: K): Call<K> =>
				(request) =>
					call(operation, () => operations[operation](request));

			// Native dialogs wait for the user, so they have no reply deadline. The flag stays set until
			// the dialog settles, even if the caller is interrupted, so a second picker cannot open.
			let picking = false;
			const picker =
				<K extends Picker>(operation: K): Call<K> =>
				(request) =>
					Effect.suspend(() => {
						if (picking)
							return Effect.fail(
								new DesktopError({ operation, message: "A file dialog is already open" })
							);
						picking = true;
						return send(operation, async () => {
							try {
								return await operations[operation](request);
							} finally {
								picking = false;
							}
						}).pipe(validated(operation));
					});

			return Desktop.of({
				readSession: call("readSession", () => bridge.readSession({})),
				refreshSession: call("refreshSession", () => bridge.refreshSession({})),
				setTodoCompletion: command("setTodoCompletion"),
				undoTodo: command("undoTodo"),
				switchWorkspace: command("switchWorkspace"),
				createWorkspace: command("createWorkspace"),
				deleteWorkspace: command("deleteWorkspace"),
				setWorkspaceSortOrder: command("setWorkspaceSortOrder"),
				setWorkspaceShowDeferred: command("setWorkspaceShowDeferred"),
				readSavedViews: command("readSavedViews"),
				saveView: command("saveView"),
				deleteView: command("deleteView"),
				selectTodoFile: picker("selectTodoFile"),
				selectNewTodoFile: picker("selectNewTodoFile"),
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
			});
		});

	static readonly layer = Layer.unwrap(Effect.sync(() => Desktop.fromBridge(window.desktop)));
}
