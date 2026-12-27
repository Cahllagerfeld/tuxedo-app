import { Context, Data, Effect, Layer, Queue, Stream } from "effect";

import {
	desktopContract,
	todoFileChangeEvent,
	type ConfirmedSession,
	type DesktopOperation,
	type DesktopRequest,
	type DesktopResponse,
	type SystemResumeObservation,
	type TodoFileChange,
	type TodoFileObservation,
} from "@tuxedo/contracts";

/** A write may still have committed, so recover through a read and never resubmit. */
export class DesktopError extends Data.TaggedError("DesktopError")<{
	readonly operation: string;
	readonly message: string;
}> {}

export type ObservationSignal =
	| { readonly _tag: "Listening" }
	| { readonly _tag: "Changed"; readonly change: TodoFileChange };

type Read = "readSession" | "refreshSession";

type Command =
	| "appendTodoLine"
	| "editTodoLine"
	| "setTodoCompletion"
	| "bulkSetTodoCompletion"
	| "deleteTodo"
	| "bulkDeleteTodos"
	| "reorderTodo"
	| "undoTodo"
	| "switchWorkspace"
	| "createWorkspace"
	| "deleteWorkspace"
	| "editWorkspace"
	| "locateTodoFile"
	| "suggestTodoFile"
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

export type DesktopBridge = Operations & TodoFileObservation & SystemResumeObservation;

type Call<K extends Command | Picker> = (
	request: DesktopRequest<K>
) => Effect.Effect<DesktopResponse<K>, DesktopError>;

const describe = (error: unknown) =>
	error instanceof Error && error.message.trim() !== "" ? error.message : String(error);

const REPLY_TIMEOUT = "30 seconds";

export const call = <K extends DesktopOperation>(
	operation: K,
	invoke: () => Promise<DesktopResponse<K>>,
	deadline = true
): Effect.Effect<DesktopResponse<K>, DesktopError> => {
	const reply = Effect.tryPromise({
		try: invoke,
		catch: (error) => new DesktopError({ operation, message: describe(error) }),
	});
	return (
		deadline
			? Effect.timeoutOrElse(reply, {
					duration: REPLY_TIMEOUT,
					orElse: () =>
						Effect.fail(
							new DesktopError({ operation, message: `No reply within ${REPLY_TIMEOUT}` })
						),
				})
			: reply
	).pipe(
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
};

export const SystemResumes = Context.Reference<Stream.Stream<void>>(
	"tuxedo/renderer/SystemResumes",
	{ defaultValue: () => Stream.never }
);

const systemResumes = (bridge: SystemResumeObservation) =>
	Layer.succeed(
		SystemResumes,
		Stream.callback<void>((queue) =>
			Effect.acquireRelease(
				Effect.sync(() => bridge.onSystemResumed(() => Queue.offerUnsafe(queue, undefined))),
				(remove) => Effect.sync(remove)
			)
		)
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
						return call(
							operation,
							async () => {
								try {
									return await operations[operation](request);
								} finally {
									picking = false;
								}
							},
							false
						);
					});

			return Desktop.of({
				readSession: call("readSession", () => bridge.readSession({})),
				refreshSession: call("refreshSession", () => bridge.refreshSession({})),
				appendTodoLine: command("appendTodoLine"),
				editTodoLine: command("editTodoLine"),
				setTodoCompletion: command("setTodoCompletion"),
				bulkSetTodoCompletion: command("bulkSetTodoCompletion"),
				deleteTodo: command("deleteTodo"),
				bulkDeleteTodos: command("bulkDeleteTodos"),
				reorderTodo: command("reorderTodo"),
				undoTodo: command("undoTodo"),
				switchWorkspace: command("switchWorkspace"),
				createWorkspace: command("createWorkspace"),
				deleteWorkspace: command("deleteWorkspace"),
				editWorkspace: command("editWorkspace"),
				locateTodoFile: command("locateTodoFile"),
				suggestTodoFile: command("suggestTodoFile"),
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
		}).pipe(Layer.merge(systemResumes(bridge)));

	static readonly layer = Layer.unwrap(Effect.sync(() => Desktop.fromBridge(window.desktop)));
}
