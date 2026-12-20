import { todoDateSchema } from "@tuxedo/contracts";

export interface DateSuggestion {
	readonly label: string;
	readonly date: string;
}

const DAY_MS = 86_400_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const UNITS = { d: "day", w: "week", m: "month" } as const;

/** Days since the Unix epoch for a valid `YYYY-MM-DD` date. UTC has no DST, so day steps stay exact. */
const epochDay = (date: string) =>
	todoDateSchema.safeParse(date).success ? Date.parse(`${date}T00:00:00Z`) / DAY_MS : null;

const LAST_DAY = epochDay("9999-12-31")!;

const isoDate = (days: number) => new Date(days * DAY_MS).toISOString().slice(0, 10);

/** The `3d`/`2w`/`1m` shortcut date, clamping months to their last day, or null beyond 9999-12-31. */
function shortcutDay(start: number, count: number, unit: keyof typeof UNITS): number | null {
	if (unit !== "m") {
		const day = start + count * (unit === "w" ? 7 : 1);
		return day <= LAST_DAY ? day : null;
	}
	const date = new Date(start * DAY_MS);
	const months = date.getUTCMonth() + count;
	const year = date.getUTCFullYear() + Math.floor(months / 12);
	if (year > 9999) return null;
	const month = months % 12;
	const lastOfMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
	return Date.UTC(year, month, Math.min(date.getUTCDate(), lastOfMonth)) / DAY_MS;
}

/**
 * Due/Show from date completions for the text after `due:` or `t:` up to the caret.
 * `today` is the local calendar date. Relative dates match by case-insensitive label prefix
 * or ISO date prefix, a weekday prefix offers its next strictly future date, and `3d`, `2w`
 * or `1m` offer that offset. Each date appears once, under its first matching label.
 */
export function dateSuggestions(today: string, prefix: string): readonly DateSuggestion[] {
	const start = epochDay(today);
	if (start === null) return [];
	const weekday = new Date(start * DAY_MS).getUTCDay();
	const needle = prefix.toLowerCase();
	const matches = [
		{ label: "Today", day: start },
		{ label: "Tomorrow", day: start + 1 },
		{ label: "This weekend", day: start + (weekday === 0 ? 0 : 6 - weekday) },
		{ label: "Next week", day: start + ((8 - weekday) % 7 || 7) },
		{ label: "In one week", day: start + 7 },
	].filter(
		({ label, day }) => label.toLowerCase().startsWith(needle) || isoDate(day).startsWith(prefix)
	);
	if (needle)
		for (const offset of [1, 2, 3, 4, 5, 6, 7]) {
			const name = WEEKDAYS[(weekday + offset) % 7]!;
			if (name.toLowerCase().startsWith(needle))
				matches.push({ label: `Next ${name}`, day: start + offset });
		}
	const shortcut = /^([1-9]\d*)([dwm])$/iu.exec(prefix);
	if (shortcut) {
		const count = Number(shortcut[1]);
		const unit = shortcut[2]!.toLowerCase() as keyof typeof UNITS;
		const day = Number.isSafeInteger(count) ? shortcutDay(start, count, unit) : null;
		if (day !== null)
			matches.push({ label: `In ${count} ${UNITS[unit]}${count === 1 ? "" : "s"}`, day });
	}
	const seen = new Set<string>();
	return matches.flatMap(({ label, day }) => {
		const date = isoDate(day);
		if (seen.has(date)) return [];
		seen.add(date);
		return [{ label, date }];
	});
}
