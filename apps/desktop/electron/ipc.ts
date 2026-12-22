import type { BrowserWindow, IpcMain, IpcMainEvent, IpcMainInvokeEvent } from "electron";

import {
	desktopContract,
	draftStatusFlush,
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

const flushDeadlineMs = 1_000;

/**
 * Waits for draft statuses still in flight from the renderer. Keys are ignored meanwhile, so text
 * cannot arrive after the answer. A renderer that does not answer cannot hold up quitting.
 */
export function flushDraftStatus(ipc: IpcMain, window: BrowserWindow): Promise<void> {
	const { webContents } = window;
	return new Promise((resolve) => {
		const ignore = (event: { preventDefault: () => void }) => event.preventDefault();
		const finish = () => {
			clearTimeout(timer);
			ipc.removeListener(draftStatusFlush.channel, receive);
			webContents.removeListener("before-input-event", ignore);
			webContents.removeListener("destroyed", finish);
			resolve();
		};
		const receive = (event: IpcMainEvent) => {
			if (event.sender === webContents) finish();
		};
		const timer = setTimeout(finish, flushDeadlineMs);
		ipc.on(draftStatusFlush.channel, receive);
		webContents.on("before-input-event", ignore);
		webContents.once("destroyed", finish);
		webContents.send(draftStatusFlush.channel, draftStatusFlush.payload.parse(null));
	});
}
