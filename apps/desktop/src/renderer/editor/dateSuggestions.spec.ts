import { describe, expect, it } from "vitest";

import { dateSuggestions } from "./dateSuggestions";

const dates = (today: string, prefix = "") =>
	dateSuggestions(today, prefix).map(({ label, date }) => `${label} ${date}`);

// 2027-12-31 is a Friday and 2028-01-02 a Sunday.
describe("dateSuggestions", () => {
	it("offers relative defaults once per date across the year boundary", () => {
		expect(dates("2027-12-31")).toEqual([
			"Today 2027-12-31",
			"Tomorrow 2028-01-01",
			"Next week 2028-01-03",
			"In one week 2028-01-07",
		]);
		expect(dates("2028-01-02")).toEqual([
			"Today 2028-01-02",
			"Tomorrow 2028-01-03",
			"In one week 2028-01-09",
		]);
	});

	it("finds a deduplicated alias by label or partial ISO prefix", () => {
		expect(dates("2027-12-31", "this")).toEqual(["This weekend 2028-01-01"]);
		expect(dates("2027-12-31", "2028-01-0")).toEqual([
			"Tomorrow 2028-01-01",
			"Next week 2028-01-03",
			"In one week 2028-01-07",
		]);
	});

	it("offers strictly future weekdays only for a weekday prefix", () => {
		expect(dates("2027-12-31", "FRI")).toEqual(["Next Friday 2028-01-07"]);
		expect(dates("2027-12-31", "t")).toEqual([
			"Today 2027-12-31",
			"Tomorrow 2028-01-01",
			"Next Tuesday 2028-01-04",
			"Next Thursday 2028-01-06",
		]);
	});

	it("expands day, week and clamped month shortcuts, rejecting invalid ones", () => {
		expect(dates("2028-01-31", "2w")).toEqual(["In 2 weeks 2028-02-14"]);
		expect(dates("2028-01-31", "1m")).toEqual(["In 1 month 2028-02-29"]);
		expect(dates("2028-01-31", "13m")).toEqual(["In 13 months 2029-02-28"]);
		for (const invalid of ["0d", "3000000d", "100000m"])
			expect(dates("2028-01-31", invalid)).toEqual([]);
	});
});
