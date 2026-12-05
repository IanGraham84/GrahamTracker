import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { detectStall } from "./stall";
import { AgentFull, AgentType, CheckRecord, ChecksMap } from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-06-15T15:00:00.000Z");

function daysAgo(days: number): string {
  return new Date(NOW - days * DAY_MS).toISOString();
}

function mark(days: number): CheckRecord {
  return { checked: true, checked_at: daysAgo(days), checked_by: "admin" };
}

function markAt(checkedAt: string | null): CheckRecord {
  return { checked: true, checked_at: checkedAt, checked_by: "admin" };
}

function fixture(options: {
  type?: AgentType;
  startDaysAgo?: number;
  snoozedUntil?: string | null;
  checks?: ChecksMap;
  examDate?: string | null;
  contractsSentAt?: string | null;
} = {}): AgentFull {
  return {
    agent: {
      id: "agent-1",
      name: "Alex Agent",
      upline: null,
      start_date: daysAgo(options.startDaysAgo ?? 0),
      type: options.type ?? "unlicensed",
      unique_token: "token",
      created_at: daysAgo(30),
      phone: null,
      email: null,
      state: null,
      notes: null,
      stall_snoozed_until: options.snoozedUntil ?? null,
      archived_at: null,
    },
    checks: options.checks ?? {},
    dates: {
      agent_id: "agent-1",
      exam_date: options.examDate ?? null,
      exam_date_set_at: null,
      contracts_sent_at: options.contractsSentAt ?? null,
    },
  };
}

function stall(full: AgentFull) {
  const original = Date.now;
  Date.now = () => NOW;
  try {
    return detectStall(full);
  } finally {
    Date.now = original;
  }
}

const APPLY = "Passed exam — apply for state licensure";
const LEAKE = "Applied for license — enroll in Leake";
const ACTIVATION = "Contracts sent — schedule Activation Call";
const LICENSED_TRACK = "Licensed — AML/SureLC/E&O not started";

describe("detectStall checkpoints", () => {
  test("stalls one day after the exam until the agent applies for licensure", () => {
    const justUnder = fixture({
      checks: { "2": markAt(new Date(NOW - DAY_MS + 1).toISOString()) },
    });
    const oneDay = fixture({ checks: { "2": mark(1) } });
    const applied = fixture({ checks: { "2": mark(10), "4": mark(10), leake: mark(10) } });

    assert.equal(stall(justUnder), null);
    assert.deepEqual(stall(oneDay), { label: APPLY });
    assert.equal(stall(applied), null);
  });

  test("does not ask a licensed agent to apply for a state license", () => {
    const licensed = fixture({
      type: "licensed",
      checks: {
        "2": mark(5),
        "7": mark(1),
        "10": mark(1),
        "12": mark(1),
        "13": mark(1),
      },
    });
    assert.equal(stall(licensed), null);
  });

  test("keeps the licensed track on rule 3 once the license is received", () => {
    const receivedBeforeApplying = fixture({
      checks: {
        "2": mark(5),
        license_received: mark(0),
      },
    });
    const receivedBeforeLeake = fixture({
      checks: {
        "2": mark(5),
        "4": mark(5),
        license_received: mark(0),
      },
    });

    assert.deepEqual(stall(receivedBeforeApplying), { label: LICENSED_TRACK });
    assert.deepEqual(stall(receivedBeforeLeake), { label: LICENSED_TRACK });
  });

  test("stalls two days after applying until Leake enrollment", () => {
    const justUnder = fixture({
      checks: {
        "2": mark(3),
        "4": markAt(new Date(NOW - 2 * DAY_MS + 1).toISOString()),
      },
    });
    const twoDays = fixture({
      checks: { "2": mark(4), "4": mark(2) },
    });
    const enrolled = fixture({
      checks: { "2": mark(10), "4": mark(10), leake: mark(1) },
    });

    assert.equal(stall(justUnder), null);
    assert.deepEqual(stall(twoDays), { label: LEAKE });
    assert.equal(stall(enrolled), null);
  });

  test("uses the step checked_at clock and ignores a check with no timestamp", () => {
    const noExamClock = fixture({ checks: { "2": markAt(null) } });
    const noApplyClock = fixture({
      checks: { "2": mark(1), "4": markAt(null) },
    });

    assert.equal(stall(noExamClock), null);
    assert.equal(stall(noApplyClock), null);
  });

  test("asks for the Activation Call one day after contracts are sent", () => {
    const ready = {
      "7": mark(1),
      "10": mark(1),
      "12": mark(1),
      "13": mark(1),
    };
    const justUnder = fixture({
      type: "licensed",
      checks: ready,
      contractsSentAt: new Date(NOW - DAY_MS + 1).toISOString(),
    });
    const oneDay = fixture({
      type: "licensed",
      checks: { ...ready, "16": mark(0) },
      contractsSentAt: daysAgo(1),
    });
    const callScheduled = fixture({
      type: "licensed",
      checks: { ...ready, activation_call: mark(0) },
      contractsSentAt: daysAgo(5),
    });
    const unlicensed = fixture({
      checks: { "2": mark(10), "4": mark(8), leake: mark(6) },
      contractsSentAt: daysAgo(1),
    });

    assert.equal(stall(justUnder), null);
    assert.deepEqual(stall(oneDay), { label: ACTIVATION });
    assert.equal(stall(callScheduled), null);
    assert.deepEqual(stall(unlicensed), { label: ACTIVATION });
  });

  test("evaluates the new checkpoints in order, ahead of the contracts rule", () => {
    const applyBeforeContracts = fixture({
      checks: { "2": mark(3) },
      contractsSentAt: daysAgo(3),
    });
    const leakeBeforeContracts = fixture({
      checks: { "2": mark(6), "4": mark(4) },
      contractsSentAt: daysAgo(2),
    });
    const contractsAfterLeake = fixture({
      checks: { "2": mark(6), "4": mark(1) },
      contractsSentAt: daysAgo(2),
    });

    assert.deepEqual(stall(applyBeforeContracts), { label: APPLY });
    assert.deepEqual(stall(leakeBeforeContracts), { label: LEAKE });
    assert.deepEqual(stall(contractsAfterLeake), { label: ACTIVATION });
  });

  test("a current snooze suppresses the new stalls", () => {
    const snoozed = fixture({
      snoozedUntil: new Date(NOW + DAY_MS).toISOString(),
      checks: { "2": mark(5) },
    });
    const expired = fixture({
      snoozedUntil: new Date(NOW - 1).toISOString(),
      checks: { "2": mark(5) },
    });

    assert.equal(stall(snoozed), null);
    assert.deepEqual(stall(expired), { label: APPLY });
  });
});

describe("detectStall unchanged rules", () => {
  test("still stalls a finished course with no exam date before the apply rule", () => {
    const full = fixture({
      checks: { course_done: mark(3), "2": mark(2) },
    });
    assert.deepEqual(stall(full), { label: "Finished course — exam not scheduled" });
  });

  test("still stalls a licensed agent who has not submitted onboarding", () => {
    const full = fixture({ type: "licensed", startDaysAgo: 2 });
    assert.deepEqual(stall(full), {
      label: "Licensed — Onboarding Application not submitted",
    });
  });

  test("still stalls an incomplete contracting bundle after 3 days", () => {
    const full = fixture({
      checks: {
        "2": mark(10),
        "4": mark(8),
        license_received: mark(6),
        "10": mark(3),
      },
    });
    assert.deepEqual(stall(full), { label: "AML/SureLC/E&O started — bundle not complete" });
  });

  test("still stalls when the exam date passed and the pass is not marked", () => {
    const full = fixture({ examDate: daysAgo(2) });
    assert.deepEqual(stall(full), { label: "Exam date passed — not marked passed" });
  });

  test("still stalls a start with no finished course after 7 days", () => {
    const full = fixture({ startDaysAgo: 7, checks: { "1": mark(7) } });
    assert.deepEqual(stall(full), { label: "Started — course not finished" });
  });
});
