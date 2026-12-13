"use client";

import { useState, type FormEvent } from "react";
import {
  ArrowDownToLine, ArrowUpRight, Check, CircleDollarSign, Clipboard, Clock3, Code2,
  CreditCard, Database, Mail, Megaphone, Plug, Plus, ShoppingBag, Target, UsersRound,
} from "lucide-react";
import { api, dateLabel, money, post, type User } from "@/lib/api";
import { Empty, ErrorState, Loading, Notice, PageHeader, Pill, Table } from "./common";
import { Modal } from "./shell";
import { Button } from "./ui/button";
import { useAction, useResource } from "./use-workspace";

const stages = ["New", "Qualified", "Proposal", "Won", "Lost"];
type Lead = { id: string; name: string; email: string | null; company: string | null; source: string | null; stage: string; value_cents: number; last_contact_at: string | null };
type Crm = {
  leads: Lead[]; stages: { stage: string; total: number; value: number }[];
  tasks: { id: string; title: string; lead: string; due_on: string; completed_at: string | null }[];
  open_pipeline_cents: number; weighted_pipeline_cents: number;
};
const stageTone: Record<string, string> = { New: "blue", Qualified: "violet", Proposal: "amber", Won: "green", Lost: "red" };

export function SalesPage({ user }: { user: User }) {
  const resource = useResource<Crm>("/leads");
  const action = useAction(resource.retry);
  const [modal, setModal] = useState<"lead" | Lead | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const filtered = resource.data?.leads.filter((lead) =>
    (filter === "all" || lead.stage === filter)
    && [lead.name, lead.company, lead.email].some((value) => value?.toLowerCase().includes(query.toLowerCase())));
  const write = user.permissions.includes("write");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    if (modal === "lead") {
      const value = { ...values, email: values.email || null, value_cents: Math.round(Number(values.amount || 0) * 100) };
      delete (value as Record<string, unknown>).amount;
      const result = await action.run(() => post("/leads", value), "Lead added.");
      if (result) setModal(null);
    } else if (modal) {
      const result = await action.run(() => post(`/leads/${modal.id}/follow-up`, values), "Follow-up scheduled.");
      if (result) setModal(null);
    }
  }

  return <>
    <PageHeader title="Sales CRM" description="Manage leads, move deals through the pipeline, and schedule follow-ups."
      action={write && <Button variant="primary" onClick={() => setModal("lead")}><Plus size={16}/> Add lead</Button>}/>
    {resource.error && <ErrorState message={resource.error} retry={resource.retry}/>}
    {action.error && !modal && <ErrorState message={action.error}/>}
    {action.message && <Notice>{action.message}</Notice>}
    {resource.loading && <Loading/>}
    {resource.data && <>
      <div className="metrics-grid crm-metrics">
        <article className="panel metric-card"><div className="metric-label"><span className="metric-icon blue"><CircleDollarSign size={17}/></span>Open pipeline</div><div className="metric-value">{money(resource.data.open_pipeline_cents, user.currency)}</div></article>
        <article className="panel metric-card"><div className="metric-label"><span className="metric-icon violet"><Target size={17}/></span>Weighted pipeline estimate</div><div className="metric-value">{money(resource.data.weighted_pipeline_cents, user.currency)}</div>
          <p className="metric-compare">Stage weights of 10%, 35%, and 65%</p></article>
        <article className="panel metric-card"><div className="metric-label"><span className="metric-icon green"><Check size={17}/></span>Won value</div><div className="metric-value">{money(resource.data.stages.find((stage) => stage.stage === "Won")?.value ?? 0, user.currency)}</div></article>
      </div>
      <section className="panel content-panel">
        <header className="panel-heading"><div><h2>Lead pipeline</h2><p>Up to 300 of the most recent leads.</p></div>
          <div className="filters">
            <input className="field panel-search" placeholder="Search leads" aria-label="Search leads" value={query} onChange={(event) => setQuery(event.target.value)}/>
            <select className="field" aria-label="Filter by stage" value={filter} onChange={(event) => setFilter(event.target.value)}>
              <option value="all">All stages</option>{stages.map((stage) => <option key={stage}>{stage}</option>)}
            </select>
          </div>
        </header>
        {filtered?.length ? <div className="tall-table"><Table headers={["Lead", "Company", "Stage", "Value", "Last contact", ""]}>
          {filtered.map((row) => <tr key={row.id}>
            <td><div className="item-name"><span className="item-icon blue"><UsersRound size={16}/></span><span><strong>{row.name}</strong><small>{row.email ?? row.source ?? "—"}</small></span></div></td>
            <td>{row.company || "—"}</td><td>{write ? <select className="field compact-field" aria-label={`Stage for ${row.name}`} value={row.stage} disabled={action.busy}
              onChange={(event) => void action.run(() => post(`/leads/${row.id}/stage`, { stage: event.target.value }), "Stage updated.")}>{stages.map((stage) => <option key={stage}>{stage}</option>)}</select> :
              <Pill tone={stageTone[row.stage]}>{row.stage}</Pill>}</td>
            <td className="table-value">{money(row.value_cents, user.currency)}</td><td>{dateLabel(row.last_contact_at)}</td>
            <td>{write && <Button onClick={() => setModal(row)}><Clock3 size={14}/> Follow up</Button>}</td>
          </tr>)}
        </Table></div> : <Empty title="No leads match this view" description="Add a lead or import leads from a CSV file."/>}
      </section>
      <section className="panel content-panel">
        <header className="panel-heading"><div><h2>Follow-ups</h2><p>Completing a follow-up updates the lead’s contact date.</p></div></header>
        {resource.data.tasks.length ? <Table headers={["Task", "Lead", "Due", "Status", ""]}>
          {resource.data.tasks.map((task) => <tr key={task.id}><td className="table-value">{task.title}</td><td>{task.lead}</td><td>{dateLabel(task.due_on)}</td>
            <td><Pill tone={task.completed_at ? "green" : "amber"}>{task.completed_at ? "Complete" : "Open"}</Pill></td>
            <td>{write && !task.completed_at && <Button disabled={action.busy} onClick={() => void action.run(() => post(`/tasks/${task.id}/complete`), "Follow-up completed.")}><Check size={15}/> Complete</Button>}</td></tr>)}
        </Table> : <Empty title="No follow-ups scheduled" description="Use a lead’s Follow up action to create your first task."/>}
      </section>
    </>}
    {modal && <Modal title={modal === "lead" ? "Add lead" : `Follow up with ${modal.name}`} close={() => setModal(null)}>
      {action.error && <ErrorState message={action.error}/>}
      <form className="form-stack" onSubmit={submit}>
        {modal === "lead" ? <>
          <label>Full name<input name="name" required minLength={2} maxLength={150}/></label>
          <label>Email<input name="email" type="email"/></label>
          <label>Company<input name="company" maxLength={150}/></label>
          <div className="form-columns"><label>Source<input name="source" maxLength={100}/></label>
            <label>Stage<select name="stage">{stages.map((stage) => <option key={stage}>{stage}</option>)}</select></label></div>
          <label>Opportunity value ({user.currency})<input name="amount" type="number" min="0" max="1000000000" step="0.01"/></label>
        </> : <>
          <label>Follow-up task<input name="title" required minLength={2} maxLength={150} placeholder="Confirm project requirements"/></label>
          <label>Due date<input name="due_on" type="date" required min={new Date().toISOString().slice(0, 10)}/></label>
        </>}
        <Button variant="primary" disabled={action.busy}>{modal === "lead" ? "Add lead" : "Schedule follow-up"}</Button>
      </form>
    </Modal>}
  </>;
}

type Integration = { id: string; name: string; category: string; protocol: string; documentation: string; status: string };
const connectorIcons = { Data: Database, Messaging: Mail, CRM: UsersRound, Advertising: Megaphone, Commerce: ShoppingBag, Accounting: CreditCard };

export function IntegrationsPage() {
  const resource = useResource<Integration[]>("/integrations");
  return <>
    <PageHeader title="Integrations" description="Review provider setup requirements and verified connections."/>
    {resource.error && <ErrorState message={resource.error} retry={resource.retry}/>}
    {resource.loading && <Loading/>}
    {resource.data && <div className="feature-grid integration-grid">
      {resource.data.map((item) => {
        const Icon = connectorIcons[item.category as keyof typeof connectorIcons] ?? Plug;
        return <article className="panel feature-card" key={item.id}>
          <header><span className="metric-icon blue"><Icon size={19}/></span><Pill tone={item.status === "connected" ? "green" : "amber"}>{item.status === "connected" ? "Connected" : "Awaiting configuration"}</Pill></header>
          <h2>{item.name}</h2><p>{item.category} · {item.protocol}</p>
          <Button asChild><a href={item.documentation} target="_blank" rel="noreferrer">Provider documentation<ArrowUpRight size={15}/></a></Button>
        </article>;
      })}
    </div>}
  </>;
}

type Settings = {
  plan: string; billing_status: string; usage: { metric: string; quantity: number }[];
  members: { id: string; full_name: string; email: string | null; role: string; created_at: string }[];
  audit: { id: string; action: string; subject: string; created_at: string }[];
};

export function SettingsPage({ user, changeUser }: { user: User; changeUser: (user: User) => void }) {
  const resource = useResource<Settings>("/settings");
  const action = useAction(resource.retry);
  const [tab, setTab] = useState("general");
  const [invite, setInvite] = useState(false);
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  const [clipboardError, setClipboardError] = useState("");
  const manager = user.permissions.includes("manage");
  const admin = user.role === "owner" || user.role === "admin";

  async function save(event: FormEvent<HTMLFormElement>, path: string) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const result = await action.run(() => post(path, fields), "Settings saved.");
    if (result) {
      try { changeUser(await api<User>("/auth/me")); } catch { resource.retry(); }
    }
  }

  return <>
    <PageHeader title="Workspace Settings" description="Manage your organization, team, usage, and audit history."
      action={<Button asChild><a href="/api-reference"><Code2 size={16}/> API reference</a></Button>}/>
    {resource.error && <ErrorState message={resource.error} retry={resource.retry}/>}
    {resource.loading && <Loading/>}
    {action.error && !invite && <ErrorState message={action.error}/>}
    {action.message && <Notice>{action.message}</Notice>}
    {resource.data && <>
      <nav className="segmented settings-tabs" aria-label="Settings sections">
        <button aria-pressed={tab === "general"} onClick={() => setTab("general")}>General</button>
        {admin && <button aria-pressed={tab === "team"} onClick={() => setTab("team")}>Team</button>}
        <button aria-pressed={tab === "usage"} onClick={() => setTab("usage")}>Usage & billing</button>
        {admin && <button aria-pressed={tab === "audit"} onClick={() => setTab("audit")}>Audit log</button>}
      </nav>
      {tab === "general" && <div className="settings-grid">
        <section className="panel content-panel"><header className="panel-heading"><div><h2>Organization</h2><p>Workspace identity and operating currency.</p></div></header>
          <form className="panel-body form-stack" onSubmit={(event) => void save(event, "/settings")}><label>Organization name<input defaultValue={user.organization} name="name" minLength={2} maxLength={120} required readOnly={!manager}/></label>
            <label>Currency<input value={user.currency} readOnly/></label>{manager && <Button variant="primary" disabled={action.busy}>Save organization</Button>}
          </form></section>
        <section className="panel content-panel"><header className="panel-heading"><div><h2>Profile</h2><p>Your display name and account details.</p></div></header>
          <form className="panel-body form-stack" onSubmit={(event) => void save(event, "/profile")}><label>Display name<input defaultValue={user.name} name="name" minLength={2} maxLength={100} required/></label>
            <label>Email<input value={user.email ?? "Demo account"} readOnly/></label><Button variant="primary" disabled={action.busy}>Save profile</Button>
          </form></section>
      </div>}
      {tab === "team" && admin && <section className="panel content-panel">
        <header className="panel-heading"><div><h2>Team members</h2><p>{user.demo ? "Team invitations are available in live workspaces." : "Generate single-use invitation links to share with teammates."}</p></div>
          {manager && !user.demo && <Button variant="primary" onClick={() => { setInvite(true); setLink(""); setCopied(false); setClipboardError(""); }}><Plus size={16}/> Invite member</Button>}</header>
        <Table headers={["Name", "Email", "Role", "Joined"]}>{resource.data.members.map((member) => <tr key={member.id}>
          <td className="table-value">{member.full_name}</td><td>{member.email || "—"}</td><td><Pill tone="blue">{member.role}</Pill></td><td>{dateLabel(member.created_at)}</td>
        </tr>)}</Table>
      </section>}
      {tab === "usage" && <section className="panel content-panel">
        <header className="panel-heading"><div><h2>Usage and billing</h2><p>Workspace usage for the last 30 days.</p></div><Pill tone="blue">{resource.data.plan} plan</Pill></header>
        <div className="panel-body"><Pill tone="amber">Billing {resource.data.billing_status.toLowerCase()}</Pill></div>
        {resource.data.usage.length ? <Table headers={["Activity", "Quantity"]}>{resource.data.usage.map((item) => <tr key={item.metric}><td className="capitalize">{item.metric.replaceAll("_", " ")}</td><td>{item.quantity}</td></tr>)}</Table> :
          <Empty title="No metered usage yet" description="Imports, agent requests, and workflow runs contribute to usage."/>}
      </section>}
      {tab === "audit" && admin && <section className="panel content-panel">
        <header className="panel-heading"><div><h2>Audit log</h2><p>Recent workspace activity from the application and workflow worker.</p></div></header>
        {resource.data.audit.length ? <Table headers={["Event", "Record", "Timestamp (UTC)"]}>{resource.data.audit.map((item) => <tr key={item.id}><td>{item.action}</td>
          <td><code>{item.subject}</code></td><td>{dateLabel(item.created_at, { year: "numeric", hour: "numeric", minute: "2-digit" })}</td></tr>)}</Table> :
          <Empty title="No audit events" description="Workspace activity will be listed here."/>}
      </section>}
    </>}
    {invite && <Modal title="Invite a teammate" close={() => setInvite(false)}>
      {action.error && <ErrorState message={action.error}/>}
      {clipboardError && <ErrorState message={clipboardError}/>}
      {link ? <div className="form-stack"><label>Invitation link<input readOnly value={link} onFocus={(event) => event.currentTarget.select()}/><small>This single-use link expires after 72 hours.</small></label>
        <Button onClick={async () => { try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setClipboardError("Select the link and copy it manually."); } }}><Clipboard size={16}/>{copied ? "Copied" : "Copy link"}</Button>
      </div> : <form className="form-stack" onSubmit={async (event) => {
        event.preventDefault();
        const result = await action.run(() => post<{ token: string }>("/team/invite", Object.fromEntries(new FormData(event.currentTarget))));
        if (result) setLink(new URL(`/?invite=${encodeURIComponent(result.token)}`, window.location.origin).toString());
      }}><label>Work email<input name="email" required type="email"/></label><label>Role<select name="role"><option value="viewer">Viewer</option><option value="analyst">Analyst</option><option value="admin">Admin</option></select></label>
        <Button variant="primary" disabled={action.busy}>Generate invite link</Button>
      </form>}
    </Modal>}
  </>;
}
