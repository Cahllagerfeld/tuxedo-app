import type { BrowserWindow, IpcMain, IpcMainEvent, IpcMainInvokeEvent } from "electron";

import {
	desktopContract,
	type DesktopOperation,
	type DesktopRequest,
	type DesktopResponse,
} from "@tuxedo/contracts";
type Request<K extends DesktopOperation> = DesktopRequest<K>;
type Response<K extends DesktopOperation> = DesktopResponse<K>;
const fromTrustedWindow = (
	event: IpcMainEvent | IpcMainInvokeEvent,
	getWindow: () => BrowserWindow | null,
	trusted: (url: string) => boolean
) => {
	const window = getWindow();
	return (
		window !== null &&
		event.sender === window.webContents &&
		event.senderFrame === window.webContents.mainFrame &&
		trusted(event.senderFrame.url)
	);
};
export function registerDesktopOperation<K extends DesktopOperation>(
	ipc: IpcMain,
	getWindow: () => BrowserWindow | null,
	trusted: (url: string) => boolean,
	operation: K,
	handler: (request: Request<K>) => Promise<Response<K>>
): () => void {
	const contract = desktopContract[operation];
	ipc.handle(contract.channel, async (event, request: unknown) => {
		if (!fromTrustedWindow(event, getWindow, trusted)) throw Error("Untrusted desktop sender");
		// The keyed schema is the source of truth for this operation at both boundaries.
		const input = contract.request.parse(request) as Request<K>;
		return contract.response.parse(await handler(input));
	});
	return () => ipc.removeHandler(contract.channel);
}
type Report<A> = {
	readonly channel: string;
	readonly payload: {
		safeParse: (input: unknown) => { success: true; data: A } | { success: false };
	};
};
/** Receives a one-way renderer message from the given window only. */
export function registerReport<A>(
	ipc: IpcMain,
	getWindow: () => BrowserWindow | null,
	trusted: (url: string) => boolean,
	contract: Report<A>,
	report: (payload: A) => void
): () => void {
	const receive = (event: IpcMainEvent, payload: unknown) => {
		const parsed = contract.payload.safeParse(payload);
		if (parsed.success && fromTrustedWindow(event, getWindow, trusted)) report(parsed.data);
	};
	ipc.on(contract.channel, receive);
	return () => ipc.removeListener(contract.channel, receive);
}
