import { join } from "node:path";
import electron from "vite-plugin-electron/simple";
import type { ElectronOptions } from "vite-plugin-electron";

export const rendererOrigin = "http://127.0.0.1:1420";

/**
 * Builds main and the sandboxed single-file preload, then launches Electron in development.
 * Without `outDir`, outputs go to `dist-electron` and Electron starts the package's `main`.
 * With `outDir`, Electron starts that directory's `main.js` so stale default artifacts never run.
 */
export function desktopElectron(desktop: string, outDir?: string) {
	let started = false;
	const start: NonNullable<ElectronOptions["onstart"]> = async ({ startup }) => {
		// The plugin's convenience environment flags must not weaken desktop isolation.
		delete process.env.ELECTRON_DISABLE_WEB_SECURITY;
		delete process.env.ELECTRON_IGNORE_CERTIFICATE_ERRORS;
		started = await startup([outDir ? join(outDir, "main.js") : "."], {
			cwd: desktop,
			env: { ...process.env, TUXEDO_RENDERER_ORIGIN: rendererOrigin },
		});
	};
	const output = outDir ? { root: desktop, build: { outDir } } : {};
	return electron({
		main: {
			entry: join(desktop, "electron/main.ts"),
			onstart: start,
			vite: output,
		},
		preload: {
			input: join(desktop, "electron/preload.ts"),
			onstart: async (context) => {
				if (started) context.reload();
				else await start(context);
			},
			vite: {
				...output,
				build: {
					...output.build,
					rolldownOptions: {
						output: { entryFileNames: "preload.cjs", codeSplitting: false },
					},
				},
			},
		},
	});
}
