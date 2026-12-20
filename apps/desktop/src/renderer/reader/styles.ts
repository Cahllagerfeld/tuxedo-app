const focusRing = "outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

export const ghost = `inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md text-sm transition-colors select-none hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50 dark:hover:bg-muted/50 ${focusRing}`;
export const iconButton = `size-8 ${ghost}`;
export const smallButton = `h-7 px-2 text-xs ${ghost}`;
export const outlineButton = `inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium whitespace-nowrap shadow-xs transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50 dark:border-input dark:bg-input/30 dark:hover:bg-input/50 ${focusRing}`;
export const pressed = "aria-pressed:bg-accent aria-pressed:text-accent-foreground";
export const sidebarHeading =
	"flex h-8 items-center px-2 text-xs font-medium text-sidebar-foreground/70";
export const sidebarToggle = `${sidebarHeading} w-full justify-between rounded-md transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground ${focusRing}`;
export const sidebarItem = `flex h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-sm transition-colors hover:bg-sidebar-accent disabled:pointer-events-none disabled:opacity-50 aria-pressed:bg-sidebar-accent aria-pressed:text-sidebar-accent-foreground ${focusRing}`;
export const input = `h-8 w-full min-w-0 rounded-md border border-input bg-transparent px-2.5 text-sm shadow-xs placeholder:text-muted-foreground disabled:opacity-50 dark:bg-input/30 [&::-webkit-search-cancel-button]:appearance-none ${focusRing} focus-visible:border-ring`;
export const chip = `inline-flex h-6 max-w-full min-w-0 items-center gap-1 rounded-md bg-muted px-2 text-xs text-foreground hover:bg-muted/70 ${focusRing}`;
export const primaryButton = `inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-md bg-primary px-2.5 text-xs font-medium whitespace-nowrap text-primary-foreground transition-colors select-none hover:bg-primary/80 disabled:pointer-events-none disabled:opacity-50 ${focusRing}`;
