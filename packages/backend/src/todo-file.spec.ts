import { describe, expect, it } from "vitest";

import { parseTodoFile } from "./todo-file";

describe("todo.txt parser", () => {
	it.each([
		["  (A) Call Mom", false, null, null],
		["\t(A) Call Mom", false, null, null],
		["  x 2011-03-03 Call Mom", false, null, null],
		["\tx 2011-03-03 Call Mom", false, null, null],
		["  2011-03-02 Call Mom", false, null, null],
		["x ", true, null, null],
		["(A) ", false, "A", null],
		["(A) 2011-03-02 Call Mom", false, "A", "2011-03-02"],
	])("reads prefixes at their source positions (%s)", (raw, completed, priority, creation_date) => {
		const file = parseTodoFile("/tmp/todo.txt", raw);
		expect(file.skipped).toEqual([]);
		expect(file.items).toMatchObject([{ raw, completed, priority, creation_date }]);
	});
	it.each([
		["+GarageSale", "+GarageSale"],
		["@phone", "@phone"],
		["due:2026-10-12", "due:2026-10-12"],
		["(A) +GarageSale @phone", "+GarageSale @phone"],
		["x 2026-10-11 +GarageSale", "+GarageSale"],
		["2026-10-11", "2026-10-11"],
	])("parses an item without separate description text (%s)", (raw, description) => {
		const file = parseTodoFile("/tmp/todo.txt", raw);
		expect(file.skipped).toEqual([]);
		expect(file.items).toHaveLength(1);
		expect(file.items[0]).toMatchObject({ raw, description });
	});
	it("parses the canonical todo.txt examples", () => {
		const file = parseTodoFile(
			"/tmp/todo.txt",
			[
				"(A) Thank Mom for the meatballs @phone",
				"2011-03-02 Document +TodoTxt task format",
				"(A) 2011-03-02 Call Mom",
				"x 2011-03-03 Call Mom",
				"x 2011-03-02 2011-03-01 Review Tim's pull request +TodoTxtTouch @github",
				"Really gotta call Mom (A) @phone @someday",
				"(b) Get back to the boss",
				"(B)->Submit TPS report",
			].join("\n")
		);

		expect(file.skipped).toEqual([]);
		expect(file.items).toMatchObject([
			{
				priority: "A",
				creation_date: null,
				completion_date: null,
				description: "Thank Mom for the meatballs",
				projects: [],
				contexts: ["phone"],
			},
			{
				priority: null,
				creation_date: "2011-03-02",
				completion_date: null,
				description: "Document task format",
				projects: ["TodoTxt"],
				contexts: [],
			},
			{
				priority: "A",
				creation_date: "2011-03-02",
				completion_date: null,
				description: "Call Mom",
			},
			{
				priority: null,
				creation_date: null,
				completion_date: "2011-03-03",
				completed: true,
				description: "Call Mom",
			},
			{
				priority: null,
				creation_date: "2011-03-01",
				completion_date: "2011-03-02",
				completed: true,
				description: "Review Tim's pull request",
				projects: ["TodoTxtTouch"],
				contexts: ["github"],
			},
			{
				priority: null,
				creation_date: null,
				completion_date: null,
				completed: false,
				description: "Really gotta call Mom (A)",
				projects: [],
				contexts: ["phone", "someday"],
			},
			{
				priority: null,
				creation_date: null,
				completion_date: null,
				description: "(b) Get back to the boss",
			},
			{
				priority: null,
				creation_date: null,
				completion_date: null,
				description: "(B)->Submit TPS report",
			},
		]);
	});

	it("treats non-ASCII date-like text as an ordinary description", () => {
		expect(parseTodoFile("/tmp/todo.txt", "éab-12-34 Invalid date\n")).toMatchObject({
			items: [{ description: "éab-12-34 Invalid date" }],
			skipped: [],
		});
	});

	it.each(["0000-02-29", "0099-02-28", "2000-02-29", "9999-12-31"])(
		"accepts Gregorian calendar date %s",
		(date) => {
			expect(parseTodoFile("/tmp/todo.txt", `${date} Valid`)).toMatchObject({
				items: [{ creation_date: date }],
				skipped: [],
			});
		}
	);
	it.each(["1900-02-29", "2026-00-01", "2026-01-00"])(
		"rejects impossible Gregorian calendar date %s with the existing reason",
		(date) => {
			expect(parseTodoFile("/tmp/todo.txt", `${date} Invalid`)).toMatchObject({
				items: [],
				skipped: [{ raw: `${date} Invalid`, reason: "date must use YYYY-MM-DD format" }],
			});
		}
	);
	it("skips date-shaped tokens with impossible calendar values", () => {
		const file = parseTodoFile(
			"/tmp/todo.txt",
			"2026-02-30 Impossible\n(A) 2026-13-01 Impossible\nx 2026-01-01 2026-02-29 Impossible\n"
		);

		expect(file.items).toEqual([]);
		expect(file.skipped.map(({ line_number, reason }) => ({ line_number, reason }))).toEqual([
			{ line_number: 1, reason: "date must use YYYY-MM-DD format" },
			{ line_number: 2, reason: "date must use YYYY-MM-DD format" },
			{ line_number: 3, reason: "date must use YYYY-MM-DD format" },
		]);
	});
});
