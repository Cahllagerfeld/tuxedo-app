import { describe, expect, it } from "vitest";
import { dateSuggestions } from "./dateSuggestions";

const dates = (today: string, prefix = "") =>
	dateSuggestions(today, prefix).map(({ label, date }) => `${label} ${date}`);

describe("dateSuggestions", () => {
	it("keeps Next Friday strictly future, drops duplicate dates and rolls over the year", () => {
		expect(dates("2027-12-31")).toEqual([
			"Today 2027-12-31",
			"Tomorrow 2028-01-01",
			"Next Friday 2028-01-07",
		]);
	});

	it("offers a collided label when the prefix selects it", () => {
		expect(dates("2026-12-24")).not.toContain("Next Friday 2026-12-25");
		expect(dates("2026-12-24", "nExT")).toEqual(["Next Friday 2026-12-25"]);
	});

	it("matches partial ISO dates", () => {
		expect(dates("2027-12-31", "2028-")).toEqual(["Tomorrow 2028-01-01", "Next Friday 2028-01-07"]);
	});
});
