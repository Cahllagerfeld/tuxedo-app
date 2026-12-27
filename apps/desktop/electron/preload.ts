import { contextBridge, ipcRenderer } from "electron";

import {
	createDesktopClient,
	draftStatusReport,
	quickAddDismissal,
	quickAddOpenedEvent,
	systemResumedEvent,
	todoFileChangeEvent,
} from "@tuxedo/contracts";
type DesktopEvent<A> = {
	readonly channel: string;
	readonly payload: {
		safeParse: (input: unknown) => { success: true; data: A } | { success: false };
	};
};
const listen = <A>({ channel, payload }: DesktopEvent<A>, listener: (data: A) => void) => {
	const receive = (_event: Electron.IpcRendererEvent, input: unknown) => {
		const parsed = payload.safeParse(input);
		if (parsed.success) listener(parsed.data);
	};
	ipcRenderer.on(channel, receive);
	return () => {
		ipcRenderer.removeListener(channel, receive);
	};
};
contextBridge.exposeInMainWorld("desktop", {
	...createDesktopClient((channel, request) => ipcRenderer.invoke(channel, request)),
	onTodoFileChanged: (listener) => listen(todoFileChangeEvent, listener),
	onSystemResumed: (listener) => listen(systemResumedEvent, () => listener()),
	onQuickAddOpened: (listener) => listen(quickAddOpenedEvent, listener),
	dismissQuickAdd() {
		ipcRenderer.send(quickAddDismissal.channel, null);
	},
	reportDraftStatus(status) {
		ipcRenderer.send(draftStatusReport.channel, draftStatusReport.payload.parse(status));
	},
} satisfies Window["desktop"]);
