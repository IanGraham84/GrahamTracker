import { computeGroupProgress, computeStage } from "./funnel";
import { detectStall } from "./stall";
import { STEP_GROUPS, STEPS, Step } from "./steps";
import { AgentFull } from "./types";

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
] as const;

// Summary columns sit ahead of the checklist matrix so a spreadsheet shows
// identity, stall, dates, notes, and section progress before the step pairs.
const SUMMARY_HEADERS = [
  "Agent ID",
  "Dashboard link",
  "Stall",
  "Exam date",
  "Contracts sent at",
  "Stall snoozed until",
  "Notes",
  ...STEP_GROUPS.map((group) => `Progress: ${group}`),
] as const;

// One header for every agent. Steps stay on their base `group` (not the
// licensed remap) and follow STEP_GROUPS, then checklist order inside a
// section. Progress cells still use computeGroupProgress, which applies
// the licensed remap and drops sections that agent type does not have.
function stepsInExportOrder(): Step[] {
  const ordered = STEP_GROUPS.flatMap((group) => STEPS.filter((step) => step.group === group));
  if (ordered.length !== STEPS.length) {
    const included = new Set(ordered.map((step) => step.id));
    const missing = STEPS.filter((step) => !included.has(step.id)).map((step) => step.id);
    throw new Error(`Checklist export is missing steps: ${missing.join(", ")}`);
  }
  return ordered;
}

function stepColumnPrefix(step: Step): string {
  return `${step.group} | ${step.id} | ${step.name}`;
}

function isoTimestamp(value: string | null | undefined): string {
  if (!value) return "";
  const time = Date.parse(value);
  if (Number.isNaN(time)) return "";
  return new Date(time).toISOString();
}

function dashboardLink(agentId: string, origin: string): string {
  const base = origin.replace(/\/+$/, "");
  return `${base}/dashboard/${agentId}`;
}

export function agentCsvRows(agents: AgentFull[], origin = ""): string[][] {
  const steps = stepsInExportOrder();
  const headers = [
    ...EXISTING_HEADERS,
    ...SUMMARY_HEADERS,
    ...steps.flatMap((step) => [
      `${stepColumnPrefix(step)} | checked`,
      `${stepColumnPrefix(step)} | checked_at`,
    ]),
  ];

  const rows = agents.map((agentFull) => {
    const { agent, checks, dates } = agentFull;
    const progress = new Map(
      computeGroupProgress(agentFull).map((group) => [group.group, `${group.checked}/${group.total}`])
    );

    return [
      agent.name,
      agent.phone ?? "",
      agent.email ?? "",
      agent.state ?? "",
      agent.upline ?? "",
      agent.type,
      computeStage(agentFull),
      agent.start_date,
      agent.archived_at ? "yes" : "no",
      agent.id,
      dashboardLink(agent.id, origin),
      detectStall(agentFull)?.label ?? "",
      dates.exam_date ?? "",
      isoTimestamp(dates.contracts_sent_at),
      agent.stall_snoozed_until ?? "",
      // Notes are one text field per agent. Nothing stores a note timestamp.
      agent.notes ?? "",
      ...STEP_GROUPS.map((group) => progress.get(group) ?? "0/0"),
      ...steps.flatMap((step) => {
        const record = checks[step.id];
        return [record?.checked ? "yes" : "no", isoTimestamp(record?.checked_at)];
      }),
    ];
  });

  return [headers, ...rows];
}
