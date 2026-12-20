import type { Html } from "effect/ui/html";

import type { ReaderProjection } from "../reader/projection";
import { ReaderSidebar, type ReaderOptions } from "../reader/Reader";
import { SidebarSwitcherTrigger, type SwitcherOptions } from "./switcher";

export const Sidebar = <M>(
	h: Html.H<M>,
	projection: ReaderProjection,
	reader: ReaderOptions<M>,
	switcher: SwitcherOptions<M>
) =>
	h.aside
		.id("workspace-sidebar")
		.class(
			"flex h-full w-(--sidebar-width) shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground"
		)
		.attr("aria-label", "Workspace")
		.children(
			h.div
				.class("flex h-(--list-header-height) shrink-0 items-center border-b border-border px-2")
				.children(SidebarSwitcherTrigger(h, switcher, projection.fileName)),
			ReaderSidebar(h, projection, reader)
		);
