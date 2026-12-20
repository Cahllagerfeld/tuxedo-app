import type { BrowserWindow, IpcMain, IpcMainEvent, IpcMainInvokeEvent } from "electron";

import {
	desktopContract,
	draftStatusReport,
	type DesktopOperation,
	type DesktopRequest,
	type DesktopResponse,
	type DraftStatus,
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
export function registerDraftStatus(
	ipc: IpcMain,
	getWindow: () => BrowserWindow | null,
	trusted: (url: string) => boolean,
	report: (status: DraftStatus) => void
): () => void {
	const receive = (event: IpcMainEvent, payload: unknown) => {
		const parsed = draftStatusReport.payload.safeParse(payload);
		if (parsed.success && fromTrustedWindow(event, getWindow, trusted)) report(parsed.data);
	};
	ipc.on(draftStatusReport.channel, receive);
	return () => ipc.removeListener(draftStatusReport.channel, receive);
}
