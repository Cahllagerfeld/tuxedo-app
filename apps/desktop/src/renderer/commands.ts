import { Effect, Schema } from "effect";
import { Command } from "effect/ui";

import { Desktop, type DesktopError } from "./Desktop";
import { AppMessage, OperationSchema, ViewsKey } from "./model";
import type { Answer, Operation, SessionCommand } from "./session";

export class ReadSession extends Command.Service<ReadSession>()("tuxedo/renderer/ReadSession", {
	args: { refresh: Schema.Boolean },
	success: AppMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const desktop = yield* Desktop;
			return ({ refresh }) =>
				(refresh ? desktop.refreshSession : desktop.readSession).pipe(
					Effect.match({
						onSuccess: (confirmed) => AppMessage.SucceededReadSession({ confirmed }),
						onFailure: (error: DesktopError) =>
							AppMessage.FailedReadSession({ reason: error.message }),
					})
				);
		})
	);
}

export class RunOperation extends Command.Service<RunOperation>()("tuxedo/renderer/RunOperation", {
	args: { operation: OperationSchema },
	success: AppMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const desktop = yield* Desktop;
			return ({ operation }) => {
				const send = desktop[operation.kind] as (
					request: Operation["request"]
				) => Effect.Effect<Answer["reply"], DesktopError>;
				return send(operation.request).pipe(
					Effect.match({
						onSuccess: (reply) =>
							AppMessage.AnsweredOperation({ answer: { ...operation, reply } as Answer }),
						onFailure: (error) => AppMessage.FailedOperation({ operation, reason: error.message }),
					})
				);
			};
		})
	);
}

export class ReadSavedViews extends Command.Service<ReadSavedViews>()(
	"tuxedo/renderer/ReadSavedViews",
	{ args: { key: ViewsKey }, success: AppMessage }
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const desktop = yield* Desktop;
			return ({ key }) =>
				desktop.readSavedViews({ workspaceId: key.workspaceId }).pipe(
					Effect.match({
						onSuccess: (reply) => AppMessage.SucceededReadSavedViews({ key, reply }),
						onFailure: (error) => AppMessage.FailedReadSavedViews({ key, reason: error.message }),
					})
				);
		})
	);
}

export class SuggestFile extends Command.Service<SuggestFile>()("tuxedo/renderer/SuggestFile", {
	args: {},
	success: AppMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const desktop = yield* Desktop;
			// Without a suggestion the user still chooses a location, so a failure is not an error.
			return () =>
				desktop.suggestTodoFile({}).pipe(
					Effect.orElseSucceed(() => null),
					Effect.map((reply) => AppMessage.SucceededSuggestFile({ reply }))
				);
		})
	);
}

export const issue = (command: SessionCommand) => {
	switch (command._tag) {
		case "Read":
			return ReadSession.make({ refresh: command.refresh });
		case "Run":
			return RunOperation.make({ operation: command.operation });
		case "SuggestFile":
			return SuggestFile.make({});
		case "ReadViews":
			return ReadSavedViews.make({
				key: { workspaceId: command.workspaceId, request: command.request },
			});
	}
};
