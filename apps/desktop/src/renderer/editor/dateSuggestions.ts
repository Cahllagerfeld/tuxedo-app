import { todoDateSchema } from "@tuxedo/contracts";

export interface DateSuggestion {
	readonly label: string;
	readonly date: string;
}

const DAY_MS = 86_400_000;
const FRIDAY = 5;

/** Days since the Unix epoch for a valid `YYYY-MM-DD` date. UTC has no DST, so day steps stay exact. */
const epochDay = (date: string) =>
	todoDateSchema.safeParse(date).success ? Date.parse(`${date}T00:00:00Z`) / DAY_MS : null;

const isoDate = (days: number) => new Date(days * DAY_MS).toISOString().slice(0, 10);

/**
 * Due/Show from date completions for the text after `due:` or `t:` up to the caret.
 * `today` is the local calendar date; a blank prefix offers every relative date once,
 * otherwise a candidate matches by case-insensitive label prefix or by ISO date prefix.
 */
export function dateSuggestions(today: string, prefix: string): readonly DateSuggestion[] {
	const start = epochDay(today);
	if (start === null) return [];
	const weekday = new Date(start * DAY_MS).getUTCDay();
	const candidates = [
		{ label: "Today", date: isoDate(start) },
		{ label: "Tomorrow", date: isoDate(start + 1) },
		{ label: "Next Friday", date: isoDate(start + ((FRIDAY - weekday + 7) % 7 || 7)) },
		{ label: "In one week", date: isoDate(start + 7) },
	];
	const needle = prefix.toLowerCase();
	const seen = new Set<string>();
	return candidates.filter(({ label, date }) => {
		const matches = label.toLowerCase().startsWith(needle) || date.startsWith(prefix);
		if (!matches || seen.has(date)) return false;
		seen.add(date);
		return true;
	});
}
