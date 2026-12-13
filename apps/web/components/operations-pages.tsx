"use client";

import { useRef, useState } from "react";
import {
  ArrowDownToLine, ArrowRight, Bot, CalendarClock, Check, ClipboardCheck, FileCheck2, GitBranch,
  PenLine, Play, Sparkles, Workflow, X,
} from "lucide-react";
import { dateLabel, post, type User } from "@/lib/api";
import { Empty, ErrorState, Loading, Notice, PageHeader, Pill, Table } from "./common";
import { Modal } from "./shell";
import { Button } from "./ui/button";
import { useAction, useResource } from "./use-workspace";

type Approval = {
  id: string; title: string; customer: string; draft: string; status: "pending" | "approved" | "rejected";
  created_at: string; decided_at: string | null; decision_note: string | null;
  workflow_run_id: string | null; contact_opt_in: boolean; activity_on: string; subsequent_orders: number;
};

const approvalTone = { pending: "amber", approved: "green", rejected: "red" };

export function ApprovalsPage({ user, navigate }: { user: User; navigate: (page: string) => void }) {
  const resource = useResource<Approval[]>("/approvals");
  const action = useAction(resource.retry);
  const [filter, setFilter] = useState("pending");
  const [opened, setOpened] = useState<Approval | null>(null);
  const [note, setNote] = useState("");
  const [closeError, setCloseError] = useState("");
  const selected = resource.data?.find((row) => row.id === opened?.id) ?? opened;
  const rows = resource.data?.filter((row) => filter === "all" || filter === row.status);

  async function decide(decision: "approved" | "rejected") {
    if (!selected) return;
    const result = await action.run(
      () => post(`/approvals/${selected.id}/decision`, { decision, note }), `Draft ${decision}.`,
    );
    if (result) setOpened(null);
  }

  async function download(item: Approval) {
    setCloseError("");
    try {
      const { draft } = await post<{ draft: string }>(`/approvals/${item.id}/export`);
      const url = URL.createObjectURL(new Blob([draft], { type: "text/plain;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "growthos-approved-reactivation-draft.txt";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
    } catch (failure) { setCloseError((failure as Error).message); }
  }

  return <>
    <PageHeader title="Approvals" description="Review reactivation drafts and record a decision before any outreach."
      action={<Button onClick={() => navigate("workflows")}><Workflow size={16}/> View workflows</Button>}/>
    {resource.error && <ErrorState message={resource.error} retry={resource.retry}/>}
    {action.message && <Notice>{action.message}</Notice>}
    <section className="panel content-panel">
      <header className="panel-heading"><div><h2>Review queue</h2><p>Approved drafts can be downloaded for authorized outreach.</p></div>
        <select aria-label="Approval status" className="field panel-search" value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="pending">Pending</option><option value="all">All decisions</option><option value="approved">Approved</option><option value="rejected">Rejected</option>
        </select></header>
      {resource.loading ? <Loading/> : rows?.length ? <Table headers={["Request", "Status", "Last purchase", "Created", ""]}>
        {rows.map((item) => <tr key={item.id}><td><div className="item-name"><span className="item-icon violet"><FileCheck2 size={16}/></span><span><strong>{item.title}</strong><small>{item.customer} · Customer reactivation</small></span></div></td>
          <td><Pill tone={approvalTone[item.status]}>{item.status}</Pill></td><td>{dateLabel(item.activity_on)}</td><td>{dateLabel(item.created_at)}</td>
          <td><Button onClick={() => { setOpened(item); setNote(""); setCloseError(""); }}>{item.status === "pending" ? "Review" : "View details"}<ArrowRight size={14}/></Button></td>
        </tr>)}
      </Table> : <Empty icon={<ClipboardCheck size={22}/>} title="No requests in this view" description="Drafts appear here after a reactivation workflow finds eligible customers."/>}
    </section>
    {selected && <Modal title={selected.title} close={() => setOpened(null)}>
      {action.error && <ErrorState message={action.error}/>}
      {closeError && <ErrorState message={closeError}/>}
      <div className="form-actions"><Pill tone={approvalTone[selected.status]}>{selected.status}</Pill><Pill tone={selected.contact_opt_in ? "green" : "muted"}>{selected.contact_opt_in ? "Outreach consent recorded" : "Consent unavailable"}</Pill></div>
      <p className="modal-copy">Last recorded order {dateLabel(selected.activity_on, { year: "numeric" })}. This message was prepared from the reactivation template.</p>
      <div className="draft-body">{selected.draft}</div>
      {selected.status === "pending" && user.permissions.includes("approve") && <div className="form-stack">
        <label>Decision note <span className="dim">(optional)</span><textarea value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} placeholder="Record context for the audit trail"/></label>
        <div className="form-actions">
          <Button variant="primary" disabled={action.busy || !selected.contact_opt_in} onClick={() => void decide("approved")}><Check size={16}/> Approve draft</Button>
          <Button variant="danger" disabled={action.busy} onClick={() => void decide("rejected")}><X size={16}/> Reject draft</Button>
        </div>
      </div>}
      {selected.status !== "pending" && <div className="form-stack">
        {selected.decision_note && <p className="modal-copy">{selected.decision_note}</p>}
        {selected.status === "approved" && <>
          <p className="modal-copy">{selected.subsequent_orders} recorded {selected.subsequent_orders === 1 ? "order" : "orders"} after approval. Counts describe timing only.</p>
          {user.permissions.includes("execute") && selected.contact_opt_in && <Button onClick={() => void download(selected)}><ArrowDownToLine size={16}/> Download approved draft</Button>}
        </>}
      </div>}
    </Modal>}
  </>;
}

type WorkflowData = {
  workflow: { id: string; title: string; interval_hours: number | null; next_run_at: string | null };
  steps: { title: string; type: string; description: string }[];
  runs: { id: string; status: string; attempts: number; created_at: string; finished_at: string | null; summary: { matched: number; drafts_created: number } | null; error: string | null }[];
};

const stepIcons = [CalendarClock, GitBranch, PenLine, FileCheck2];
const runTone: Record<string, string> = { queued: "muted", running: "blue", succeeded: "green", failed: "red" };

export function WorkflowsPage({ user, navigate }: { user: User; navigate: (page: string) => void }) {
  const resource = useResource<WorkflowData>("/workflows", 3_000);
  const action = useAction(resource.retry);
  const [frequency, setFrequency] = useState<string | null>(null);
  const pendingKey = useRef<string | null>(null);
  const current = resource.data?.workflow.interval_hours === 24 ? "daily" : resource.data?.workflow.interval_hours === 168 ? "weekly" : "manual";

  async function run() {
    pendingKey.current ??= crypto.randomUUID();
    const result = await action.run(() => post("/workflows/reactivation/run", { key: pendingKey.current }), "Workflow run queued.");
    if (result) pendingKey.current = null;
  }

  async function save() {
    const result = await action.run(() => post("/workflows/reactivation/schedule", { frequency: frequency ?? current }), "Workflow schedule saved.");
    if (result) setFrequency(null);
  }

  return <>
    <PageHeader title="Workflows" description="Configure the reactivation workflow and follow every execution through review."
      action={<>{user.permissions.includes("recommend") && <Button variant="primary" disabled={action.busy || !resource.data} onClick={() => void run()}><Play size={15}/> Run workflow</Button>}</>}/>
    {action.error && <ErrorState message={action.error}/>}
    {action.message && <Notice>{action.message}</Notice>}
    {resource.error && <ErrorState message={resource.error} retry={resource.retry}/>}
    {resource.loading && <Loading/>}
    {resource.data && <>
      <section className="panel content-panel">
        <header className="panel-heading"><div><h2>{resource.data.workflow.title}</h2><p>Prepare outreach for opted-in customers who have not purchased for at least 45 days.</p></div><Pill tone="violet">Approval required</Pill></header>
        <div className="workflow-steps">
          {resource.data.steps.map((step, index) => {
            const Icon = stepIcons[index] ?? Workflow;
            return <article className="workflow-step" key={step.type}><span className={"metric-icon " + (index === 3 ? "violet" : "blue")}><Icon size={18}/></span>
              <Pill tone="blue">{step.type}</Pill><h3>{step.title}</h3><p>{step.description}</p>
            </article>;
          })}
        </div>
        <div className="panel-body workflow-schedule">
          <div><h3>Schedule</h3><p>{resource.data.workflow.next_run_at ? `Next run ${dateLabel(resource.data.workflow.next_run_at, { hour: "numeric", minute: "2-digit" })} UTC` : "Runs on demand."}</p></div>
          {user.permissions.includes("manage") && <div className="form-actions">
            <select aria-label="Workflow schedule" className="field" value={frequency ?? current} onChange={(event) => setFrequency(event.target.value)}>
              <option value="manual">On demand</option><option value="daily">Daily</option><option value="weekly">Weekly</option>
            </select><Button disabled={action.busy || !frequency || current === frequency} onClick={() => void save()}>Save schedule</Button>
          </div>}
        </div>
      </section>
      <section className="panel content-panel">
        <header className="panel-heading"><div><h2>Execution log</h2><p>Status, processing attempts, and draft counts for recent runs.</p></div><Button onClick={() => navigate("approvals")}><FileCheck2 size={15}/> Open approvals</Button></header>
        {resource.data.runs.length ? <Table headers={["Run", "Started", "Status", "Attempts", "Result"]}>
          {resource.data.runs.map((run) => <tr key={run.id}><td><code>{run.id.slice(0, 8)}</code></td>
            <td>{dateLabel(run.created_at, { hour: "numeric", minute: "2-digit" })}</td><td><Pill tone={runTone[run.status]}>{run.status}</Pill></td><td>{run.attempts}</td>
            <td>{run.summary ? `${run.summary.drafts_created} drafts created` : run.error ?? "—"}</td></tr>)}
        </Table> : <Empty title="No workflow runs yet" description="Run the reactivation workflow to see its execution log." icon={<Workflow size={22}/>}/>}
      </section>
    </>}
  </>;
}

type AgentData = {
  agents: { slug: string; name: string; scope: string; capabilities: string[]; engine: string }[];
  runs: { id: string; slug: string; objective: string; status: string; provider: string; created_at: string }[];
  answer_available: boolean;
};

export function AgentsPage({ navigate }: { navigate: (page: string) => void }) {
  const resource = useResource<AgentData>("/agents");
  const targets: Record<string, string> = { "business-brain": "brain", growth: "workflows", finance: "lost-revenue", sales: "sales" };
  return <>
    <PageHeader title="AI Workforce" description="Review the specialized agents, their permitted capabilities, and recorded AI runs."/>
    {resource.error && <ErrorState message={resource.error} retry={resource.retry}/>}
    {resource.loading && <Loading/>}
    {resource.data && <>
      <div className="feature-grid">
        {resource.data.agents.map((agent) => <article className="panel feature-card" key={agent.slug}>
          <header><span className="metric-icon blue">{agent.engine === "openai" ? <Sparkles size={19}/> : <Bot size={19}/>}</span>
            <Pill tone={agent.engine === "rules" ? "blue" : resource.data?.answer_available ? "green" : "amber"}>
              {agent.engine === "rules" ? "Rule-based" : resource.data?.answer_available ? "OpenAI configured" : "AI key required"}
            </Pill></header>
          <h2>{agent.name}</h2><p>{agent.scope}</p><div className="feature-tags">{agent.capabilities.map((item) => <Pill key={item}>{item}</Pill>)}</div>
          <Button onClick={() => navigate(targets[agent.slug])}>Open workspace<ArrowRight size={15}/></Button>
        </article>)}
      </div>
      <section className="panel content-panel">
        <header className="panel-heading"><div><h2>AI execution history</h2><p>Recorded structured-answer runs and provider outcomes.</p></div></header>
        {resource.data.runs.length ? <Table headers={["Agent", "Objective", "Provider", "Status", "Created"]}>
          {resource.data.runs.map((run) => <tr key={run.id}><td>{run.slug}</td><td className="truncate-cell">{run.objective}</td>
            <td>{run.provider}</td><td><Pill tone={runTone[run.status]}>{run.status}</Pill></td><td>{dateLabel(run.created_at)}</td></tr>)}
        </Table> : <Empty title="No generated-answer runs" description="AI runs appear here after an authorized Business Brain answer request."/>}
      </section>
    </>}
  </>;
}
