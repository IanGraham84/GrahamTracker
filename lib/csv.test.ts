import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { toCsv } from "./csv";

function parseCsv(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < csv.length; i++) {
    const c = csv[i];
    if (inQuotes) {
      if (c === '"') {
        if (csv[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
      continue;
    }
    if (c === '"') {
      inQuotes = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += c;
    }
  }

  if (inQuotes) throw new Error("unterminated CSV quote");
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

describe("toCsv", () => {
  test("quotes fields that contain commas, quotes, or newlines", () => {
    const note = 'He said "ready",\r\nthen left';
    const csv = toCsv([
      ["Name", "Notes"],
      ["Doe, Jane", note],
    ]);

    assert.equal(csv, 'Name,Notes\n"Doe, Jane","He said ""ready"",\r\nthen left"');
    assert.deepEqual(parseCsv(csv), [
      ["Name", "Notes"],
      ["Doe, Jane", note],
    ]);
  });

  test("leaves plain fields unquoted", () => {
    assert.equal(toCsv([["Name", "Stage"], ["Alex", "Started"]]), "Name,Stage\nAlex,Started");
  });
});
