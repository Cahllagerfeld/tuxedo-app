import { basename, dirname, extname } from "node:path";

import type { Catalogue } from "@tuxedo/contracts";

type Workspaces = Catalogue["workspaces"];

const colors = ["blue", "green", "amber", "red", "violet", "pink", "cyan", "orange"] as const;

const titled = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Names a Workspace after its Todo file, then its folder, then a number, so names stay unique. */
export function defaultName(todoPath: string, workspaces: Workspaces): string {
	const taken = new Set(workspaces.map(({ name }) => name.toLowerCase()));
	const free = (name: string) => name !== "" && !taken.has(name.toLowerCase());
	const file = titled(basename(todoPath, extname(todoPath)).trim()) || "Todo";
	const folder = titled(basename(dirname(todoPath)).trim());
	const named = [file, folder].find(free);
	if (named !== undefined) return named;
	let number = 2;
	while (!free(`${file} ${number}`)) number++;
	return `${file} ${number}`;
}

export function defaultColor(workspaces: Workspaces): (typeof colors)[number] {
	const uses = (color: string) => workspaces.filter((w) => w.color === color).length;
	return colors.reduce((least, color) => (uses(color) < uses(least) ? color : least));
}
