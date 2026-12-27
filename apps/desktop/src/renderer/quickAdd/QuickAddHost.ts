import { Context, Effect, Layer, Queue, Stream } from "effect";

import type {
	ConfirmedSession,
	DesktopAPI,
	DesktopRequest,
	DesktopResponse,
	QuickAddPanelBridge,
} from "@tuxedo/contracts";

import { call, type DesktopError } from "../Desktop";

/** The part of the desktop bridge the Quick add panel may use. */
export class QuickAddHost extends Context.Service<
	QuickAddHost,
	{
		readonly opened: Stream.Stream<ConfirmedSession>;
		readonly add: (
			request: DesktopRequest<"quickAddLine">
		) => Effect.Effect<DesktopResponse<"quickAddLine">, DesktopError>;
		readonly dismiss: Effect.Effect<void>;
	}
>()("tuxedo/renderer/QuickAddHost") {
	static readonly fromBridge = (bridge: Pick<DesktopAPI, "quickAddLine"> & QuickAddPanelBridge) =>
		Layer.succeed(QuickAddHost, {
			opened: Stream.callback<ConfirmedSession>((queue) =>
				Effect.acquireRelease(
					Effect.sync(() =>
						bridge.onQuickAddOpened((confirmed) => Queue.offerUnsafe(queue, confirmed))
					),
					(remove) => Effect.sync(remove)
				)
			),
			// No reply deadline: the panel cannot check the List, so a slow save stays pending rather
			// than inviting a second one.
			add: (request) => call("quickAddLine", () => bridge.quickAddLine(request), false),
			dismiss: Effect.sync(() => bridge.dismissQuickAdd()),
		});
}
