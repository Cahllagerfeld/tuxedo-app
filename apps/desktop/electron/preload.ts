import { contextBridge, ipcRenderer } from "electron";

import {
	createDesktopClient,
	draftStatusFlush,
	draftStatusReport,
	systemResumedEvent,
	todoFileChangeEvent,
	type SystemResumeObservation,
	type TodoFileObservation,
} from "@tuxedo/contracts";
const observation: TodoFileObservation & SystemResumeObservation = {
	onTodoFileChanged(listener) {
		const receive = (_event: Electron.IpcRendererEvent, payload: unknown) => {
			const parsed = todoFileChangeEvent.payload.safeParse(payload);
			if (parsed.success) listener(parsed.data);
		};
		ipcRenderer.on(todoFileChangeEvent.channel, receive);
		return () => {
			ipcRenderer.removeListener(todoFileChangeEvent.channel, receive);
		};
	},
	onSystemResumed(listener) {
		const receive = (_event: Electron.IpcRendererEvent, payload: unknown) => {
			if (systemResumedEvent.payload.safeParse(payload).success) listener();
		};
		ipcRenderer.on(systemResumedEvent.channel, receive);
		return () => {
			ipcRenderer.removeListener(systemResumedEvent.channel, receive);
		};
	},
};
ipcRenderer.on(draftStatusFlush.channel, () =>
	ipcRenderer.send(draftStatusFlush.channel, draftStatusFlush.payload.parse(null))
);
contextBridge.exposeInMainWorld("desktop", {
	...createDesktopClient((channel, request) => ipcRenderer.invoke(channel, request)),
	...observation,
	reportDraftStatus(status) {
		ipcRenderer.send(draftStatusReport.channel, draftStatusReport.payload.parse(status));
	},
} satisfies Window["desktop"]);
