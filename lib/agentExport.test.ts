import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { agentCsvRows } from "./agentExport";
import { toCsv } from "./csv";
import { computeGroupProgress, computeStage } from "./funnel";
import { detectStall } from "./stall";
import { STEP_GROUPS, STEPS } from "./steps";
import { Agent, AgentDates, AgentFull, ChecksMap } from "./types";

const EXISTING_HEADERS = [
  "Name",
  "Phone",
  "Email",
  "State",
  "Upline",
  "Type",
  "Stage",
  "Start date",
  "Archived",
];

const SUMMARY_HEADERS = [
  "Agent ID",
  "Dashboard link",
  "Stall",
  "Exam date",
  "Contracts sent at",
  "Stall snoozed until",
  "Notes",
  ...STEP_GROUPS.map((group) => `Progress: ${group}`),
];

function full(overrides: {
  agent?: Partial<Agent>;
  checks?: ChecksMap;
  dates?: Partial<AgentDates>;
} = {}): AgentFull {
  const agent: Agent = {
    id: "agent-1",
    name: "Alex Agent",
    upline: "Jordan",
    start_date: "2026-06-01",
    type: "unlicensed",
    unique_token: "token-1",
    created_at: "2026-06-01T00:00:00.000Z",
    phone: "555-0100",
    email: "alex@example.com",
    state: "FL",
    notes: null,
    stall_snoozed_until: null,
    archived_at: null,
    ...overrides.agent,
  };
  return {
    agent,
    checks: overrides.checks ?? {},
    dates: {
      exam_date: null,
      exam_date_set_at: null,
      contracts_sent_at: null,
      ...overrides.dates,
      agent_id: agent.id,
    },
  };
}

function headerIndex(headers: string[], name: string): number {
  const index = headers.indexOf(name);
  assert.notEqual(index, -1, `missing column ${name}`);
  return index;
}

function checkedHeader(stepId: string): string {
  const step = STEPS.find((item) => item.id === stepId);
  assert.ok(step, stepId);
  return `${step.group} | ${step.id} | ${step.name} | checked`;
}

function checkedAtHeader(stepId: string): string {
  const step = STEPS.find((item) => item.id === stepId);
  assert.ok(step, stepId);
  return `${step.group} | ${step.id} | ${step.name} | checked_at`;
}

describe("agent CSV export", () => {
  test("keeps the original columns first and adds a stable checklist schema", () => {
    const [headers] = agentCsvRows([]);
    const orderedIds = STEP_GROUPS.flatMap((group) =>
      STEPS.filter((step) => step.group === group).map((step) => step.id)
    );

    assert.deepEqual(headers.slice(0, EXISTING_HEADERS.length), EXISTING_HEADERS);
    assert.deepEqual(
      headers.slice(EXISTING_HEADERS.length, EXISTING_HEADERS.length + SUMMARY_HEADERS.length),
      SUMMARY_HEADERS
    );
    assert.equal(new Set(headers).size, headers.length);
    assert.equal(orderedIds.length, STEPS.length);

    const stepHeaders = headers.slice(EXISTING_HEADERS.length + SUMMARY_HEADERS.length);
    assert.equal(stepHeaders.length, STEPS.length * 2);
    orderedIds.forEach((id, index) => {
      assert.equal(stepHeaders[index * 2], checkedHeader(id));
      assert.equal(stepHeaders[index * 2 + 1], checkedAtHeader(id));
    });

    assert.equal(
      checkedHeader("1"),
      "Getting started | 1 | Watch welcome video and create email | checked"
    );
    assert.ok(STEPS.find((step) => step.id === "course_done")?.unlicensedOnly);
    assert.ok(headers.includes(checkedHeader("course_done")));
    assert.ok(checkedHeader("7").startsWith("Licensing | 7 | "));
    assert.ok(
      headerIndex(headers, checkedHeader("1")) < headerIndex(headers, checkedHeader("2"))
    );
    assert.ok(
      headerIndex(headers, checkedHeader("leake")) < headerIndex(headers, checkedHeader("10"))
    );
  });

  test("exports checklist state, stall inputs, progress, and the banner label", () => {
    const agentFull = full({
      checks: {
        "1": { checked: true, checked_at: "2026-06-02T15:04:05-04:00", checked_by: "agent" },
        course_done: { checked: true, checked_at: null, checked_by: "admin" },
        "2": { checked: false, checked_at: "2026-06-03T00:00:00.000Z", checked_by: null },
      },
      dates: {
        exam_date: "2026-06-20",
        contracts_sent_at: "2026-06-11T18:00:00+00:00",
      },
    });
    const [headers, row] = agentCsvRows([agentFull], "https://tracker.example/");

    assert.equal(row.length, headers.length);
    assert.equal(row[headerIndex(headers, "Name")], "Alex Agent");
    assert.equal(row[headerIndex(headers, "Phone")], "555-0100");
    assert.equal(row[headerIndex(headers, "Email")], "alex@example.com");
    assert.equal(row[headerIndex(headers, "State")], "FL");
    assert.equal(row[headerIndex(headers, "Upline")], "Jordan");
    assert.equal(row[headerIndex(headers, "Type")], "unlicensed");
    assert.equal(row[headerIndex(headers, "Stage")], computeStage(agentFull));
    assert.equal(row[headerIndex(headers, "Start date")], "2026-06-01");
    assert.equal(row[headerIndex(headers, "Archived")], "no");
    assert.equal(row[headerIndex(headers, "Agent ID")], "agent-1");
    assert.equal(
      row[headerIndex(headers, "Dashboard link")],
      "https://tracker.example/dashboard/agent-1"
    );
    assert.equal(row[headerIndex(headers, "Stall")], detectStall(agentFull)?.label ?? "");
    assert.equal(row[headerIndex(headers, "Exam date")], "2026-06-20");
    assert.equal(row[headerIndex(headers, "Contracts sent at")], "2026-06-11T18:00:00.000Z");
    assert.equal(row[headerIndex(headers, "Stall snoozed until")], "");
    assert.equal(row[headerIndex(headers, "Notes")], "");

    for (const group of STEP_GROUPS) {
      const progress = computeGroupProgress(agentFull).find((item) => item.group === group);
      assert.equal(
        row[headerIndex(headers, `Progress: ${group}`)],
        progress ? `${progress.checked}/${progress.total}` : "0/0"
      );
    }

    assert.equal(row[headerIndex(headers, checkedHeader("1"))], "yes");
    assert.equal(
      row[headerIndex(headers, checkedAtHeader("1"))],
      "2026-06-02T19:04:05.000Z"
    );
    assert.equal(row[headerIndex(headers, checkedHeader("course_done"))], "yes");
    assert.equal(row[headerIndex(headers, checkedAtHeader("course_done"))], "");
    assert.equal(row[headerIndex(headers, checkedHeader("2"))], "no");
    assert.equal(row[headerIndex(headers, checkedAtHeader("2"))], "2026-06-03T00:00:00.000Z");
    assert.equal(row[headerIndex(headers, checkedHeader("leake"))], "no");
    assert.equal(row[headerIndex(headers, checkedAtHeader("leake"))], "");
  });

  test("uses licensed section progress and leaves inapplicable steps unchecked", () => {
    const agentFull = full({
      agent: { type: "licensed", archived_at: "2026-07-01T00:00:00.000Z", phone: null, upline: null },
      checks: {
        "7": { checked: true, checked_at: "2026-06-04T00:00:00.000Z", checked_by: "admin" },
      },
    });
    const [headers, row] = agentCsvRows([agentFull]);

    assert.equal(row[headerIndex(headers, "Archived")], "yes");
    assert.equal(row[headerIndex(headers, "Phone")], "");
    assert.equal(row[headerIndex(headers, "Upline")], "");
    assert.equal(row[headerIndex(headers, "Stage")], computeStage(agentFull));
    assert.equal(row[headerIndex(headers, "Dashboard link")], "/dashboard/agent-1");
    assert.equal(row[headerIndex(headers, "Progress: Licensing")], "0/0");
    assert.equal(row[headerIndex(headers, checkedHeader("7"))], "yes");
    assert.equal(row[headerIndex(headers, checkedHeader("course_done"))], "no");
    assert.equal(row[headerIndex(headers, checkedAtHeader("course_done"))], "");

    const gettingStarted = computeGroupProgress(agentFull).find((item) => item.group === "Getting started");
    assert.ok(gettingStarted);
    assert.equal(gettingStarted.checked, 1);
    assert.equal(
      row[headerIndex(headers, "Progress: Getting started")],
      `${gettingStarted.checked}/${gettingStarted.total}`
    );
  });

  test("stall column uses the banner label, including when the course is finished", () => {
    const original = Date.now;
    Date.now = () => Date.parse("2026-06-15T15:00:00.000Z");
    try {
      const agentFull = full({
        checks: {
          course_done: { checked: true, checked_at: "2026-06-10T00:00:00.000Z", checked_by: "admin" },
        },
      });
      const [headers, row] = agentCsvRows([agentFull]);
      assert.deepEqual(detectStall(agentFull), { label: "Finished course — exam not scheduled" });
      assert.equal(row[headerIndex(headers, "Stall")], "Finished course — exam not scheduled");
    } finally {
      Date.now = original;
    }
  });

  test("a current snooze clears the stall label and keeps the snooze date", () => {
    const agentFull = full({
      agent: { stall_snoozed_until: "2099-01-01" },
      checks: {
        course_done: { checked: true, checked_at: "2026-06-01T00:00:00.000Z", checked_by: "admin" },
      },
    });
    const [headers, row] = agentCsvRows([agentFull], "https://tracker.example");

    assert.equal(detectStall(agentFull), null);
    assert.equal(row[headerIndex(headers, "Stall")], "");
    assert.equal(row[headerIndex(headers, "Stall snoozed until")], "2099-01-01");
    assert.equal(row[headerIndex(headers, "Exam date")], "");
    assert.equal(row[headerIndex(headers, "Contracts sent at")], "");
  });

  test("preserves agent order and escapes notes", () => {
    const note = 'Ping "Beth", then\r\ncall the upline';
    const first = full({
      agent: { id: "agent-a", name: "Doe, Jane", notes: note },
    });
    const second = full({ agent: { id: "agent-b", name: "Sam" } });
    const rows = agentCsvRows([first, second], "https://tracker.example");
    const csv = toCsv(rows);
    const parsed = parseCsv(csv);

    assert.equal(parsed.length, 3);
    assert.equal(parsed[1][headerIndex(parsed[0], "Agent ID")], "agent-a");
    assert.equal(parsed[1][headerIndex(parsed[0], "Name")], "Doe, Jane");
    assert.equal(parsed[1][headerIndex(parsed[0], "Notes")], note);
    assert.equal(parsed[2][headerIndex(parsed[0], "Agent ID")], "agent-b");
    assert.equal(parsed[1].length, parsed[0].length);
    assert.match(csv, /"Doe, Jane"/);
    assert.match(csv, /"Ping ""Beth"", then\r\ncall the upline"/);
  });
});

function parseCsv(csv: string): string[][] {
  const parsed: string[][] = [];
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
      parsed.push(row);
      row = [];
      field = "";
    } else {
      field += c;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    parsed.push(row);
  }
  return parsed;
}
