import { contextBridge, ipcRenderer } from "electron";

import {
	createDesktopClient,
	draftStatusReport,
	quickAddDismissal,
	quickAddOpenedEvent,
	systemResumedEvent,
	todoFileChangeEvent,
	type SystemResumeObservation,
	type QuickAddPanelBridge,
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
const quickAddPanel: QuickAddPanelBridge = {
	onQuickAddOpened(listener) {
		const receive = (_event: Electron.IpcRendererEvent, payload: unknown) => {
			const parsed = quickAddOpenedEvent.payload.safeParse(payload);
			if (parsed.success) listener(parsed.data);
		};
		ipcRenderer.on(quickAddOpenedEvent.channel, receive);
		return () => {
			ipcRenderer.removeListener(quickAddOpenedEvent.channel, receive);
		};
	},
	dismissQuickAdd() {
		ipcRenderer.send(quickAddDismissal.channel, null);
	},
};
contextBridge.exposeInMainWorld("desktop", {
	...createDesktopClient((channel, request) => ipcRenderer.invoke(channel, request)),
	...observation,
	...quickAddPanel,
	reportDraftStatus(status) {
		ipcRenderer.send(draftStatusReport.channel, draftStatusReport.payload.parse(status));
	},
} satisfies Window["desktop"]);
