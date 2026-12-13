"use client";

import { useState, type FormEvent } from "react";
import {
  ArrowDownToLine, ArrowRight, BookOpen, BrainCircuit, CircleDollarSign, FileText, Search,
  Sparkles, Target, Trash2, UploadCloud, UsersRound,
} from "lucide-react";
import { api, dateLabel, money, post, type Opportunity, type User } from "@/lib/api";
import { Empty, ErrorState, Loading, Notice, PageHeader, Pill, Table } from "./common";
import { OpportunityName } from "./dashboard";
import { Modal } from "./shell";
import { useAction, useResource } from "./use-workspace";
import { Button } from "./ui/button";

export function RevenuePage({ user, growth, navigate }: { user: User; growth?: boolean; navigate: (page: string) => void }) {
  const resource = useResource<Opportunity[]>("/opportunities");
  const action = useAction(resource.retry);
  const [status, setStatus] = useState("open");
  const [rule, setRule] = useState("all");
  const rows = resource.data?.filter((row) =>
    (!growth || row.rule === "dormant_customer" || row.rule === "uncontacted_lead")
    && (rule === "all" || row.rule === rule) && (status === "all" || row.status === status));
  return <>
    <PageHeader title={growth ? "AI Growth Engine" : "Lost Revenue Hunter"} description={growth ?
      "Prioritize reactivation and follow-up signals from your customer and sales history." :
      "Surface overdue invoices, neglected leads, and other recoverable revenue signals."}
      action={<>
        {growth && <Button onClick={() => navigate("workflows")}><ArrowRight size={16}/> Reactivation workflow</Button>}
        {user.permissions.includes("recommend") && <Button variant="primary" disabled={action.busy}
          onClick={() => void action.run(() => post<{open: number}>("/opportunities/scan"), (result) => `Scan complete. ${result.open} open opportunities across all rules.`)}>
          <Search size={16}/>{action.busy ? "Scanning…" : "Run scan"}</Button>}
      </>}/>
    {action.error && <ErrorState message={action.error}/>}
    {action.message && <Notice>{action.message}</Notice>}
    {resource.error && <ErrorState message={resource.error} retry={resource.retry}/>}
    <section className="panel content-panel">
      <header className="panel-heading"><div><h2>{growth ? "Growth opportunities" : "Detected signals"}</h2><p>Potential values are based on source records and may overlap.</p></div>
        <div className="filters">
          <select className="field" aria-label="Opportunity status" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="open">Open</option><option value="dismissed">Dismissed</option><option value="resolved">Resolved</option><option value="all">All statuses</option>
          </select>
          {!growth && <select className="field" aria-label="Opportunity type" value={rule} onChange={(event) => setRule(event.target.value)}>
            <option value="all">All signals</option><option value="overdue_invoice">Overdue invoices</option>
            <option value="uncontacted_lead">Missed follow-up</option><option value="dormant_customer">Reactivation</option><option value="duplicate_expense">Possible duplicates</option>
          </select>}
        </div>
      </header>
      {resource.loading ? <Loading/> : rows?.length ? <Table headers={["Opportunity", "Rule", "Priority", "Amount", "Status", ""]}>
        {rows.map((row) => <tr key={row.id}><td><OpportunityName row={row}/></td><td>{row.label}</td>
          <td><Pill tone={row.priority === "high" ? "red" : row.priority === "medium" ? "amber" : "muted"}>{row.priority}</Pill></td>
          <td className="table-value">{row.amount_cents === null ? "—" : money(row.amount_cents, user.currency)}</td><td><Pill>{row.status}</Pill></td>
          <td>{row.status === "open" && user.permissions.includes("write") && <Button variant="ghost" disabled={action.busy}
            onClick={() => void action.run(() => post(`/opportunities/${row.id}/dismiss`), "Opportunity dismissed.")}>Dismiss</Button>}</td></tr>)}
      </Table> : <Empty title="No opportunities match this view" description="Import source records and run a scan to identify new signals."
        action={user.permissions.includes("write") && <Button onClick={() => navigate("imports")}>Import data</Button>}/>}
    </section>
  </>;
}

const importTypes = [
  { id: "customers", name: "Customers", desc: "Import customers first to link order and invoice records." },
  { id: "orders", name: "Orders", desc: "Import purchase dates and amounts to enable customer reactivation." },
  { id: "invoices", name: "Invoices", desc: "Import issue dates, due dates, and payment dates to calculate cash revenue and receivables." },
  { id: "expenses", name: "Expenses", desc: "Import recorded expenses with dates, categories, and vendors." },
  { id: "leads", name: "Leads", desc: "Import prospects with pipeline stages, values, and contact dates." },
];

type ImportRow = { id: string; kind: string; filename: string; row_count: number; created_at: string };

export function ImportsPage({ user }: { user: User }) {
  const resource = useResource<ImportRow[]>("/imports");
  const action = useAction(resource.retry);
  const [kind, setKind] = useState(importTypes[0]);
  const [file, setFile] = useState<File | null>(null);
  const [fileVersion, setFileVersion] = useState(0);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) return;
    const body = new FormData();
    body.set("file", file);
    const result = await action.run(() => api<{ rows: number }>(`/imports/${kind.id}`, { method: "POST", body }),
      (value) => `Imported ${value.rows} ${value.rows === 1 ? "record" : "records"}.`);
    if (result) { setFile(null); setFileVersion((value) => value + 1); }
  }

  return <>
    <PageHeader title="Data Imports" description="Bring authorized business records into your workspace from a CSV file."/>
    {action.error && <ErrorState message={action.error}/>}
    {action.message && <Notice>{action.message}</Notice>}
    <section className="panel content-panel">
      <header className="panel-heading"><div><h2>Upload a CSV</h2><p>Files can contain up to 2,500 records and must be 1 MB or smaller.</p></div>
        <Button asChild><a href={`/api/imports/${kind.id}/template`} download><ArrowDownToLine size={15}/> CSV template</a></Button></header>
      <form className="panel-body form-stack" onSubmit={submit}>
        <label>Record type<select value={kind.id} onChange={(event) => {
          setKind(importTypes.find((item) => item.id === event.target.value) ?? importTypes[0]);
          setFile(null); setFileVersion((value) => value + 1);
        }}>{importTypes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><small>{kind.desc}</small></label>
        {user.permissions.includes("write") && <>
          <label className="upload-area"><span className="empty-icon"><UploadCloud size={21}/></span>
            <strong>{file?.name ?? "Choose a CSV file"}</strong>
            <small>Use YYYY-MM-DD for dates and an external ID for each record.</small>
            <input key={fileVersion} type="file" accept=".csv,text/csv" onChange={(event) => setFile(event.target.files?.[0] ?? null)} aria-label="Choose CSV file"/></label>
          <Button variant="primary" disabled={!file || action.busy}><UploadCloud size={16}/>{action.busy ? "Importing…" : "Import CSV"}</Button>
        </>}
      </form>
    </section>
    <section className="panel content-panel">
      <header className="panel-heading"><div><h2>Import history</h2><p>Successful imports and their record counts.</p></div></header>
      {resource.error && <ErrorState message={resource.error} retry={resource.retry}/>}
      {resource.loading ? <Loading/> : resource.data?.length ? <Table headers={["File", "Type", "Records", "Imported"]}>
        {resource.data.map((row) => <tr key={row.id}><td><div className="inline-icon"><FileText size={16}/>{row.filename}</div></td>
          <td><Pill>{row.kind}</Pill></td><td>{row.row_count}</td><td>{dateLabel(row.created_at, { year: "numeric" })}</td></tr>)}
      </Table> : <Empty title="No imports yet" description="Successful CSV uploads will appear here."/>}
    </section>
  </>;
}

type Doc = { id: string; title: string; passages: number; embedded: number; created_at: string };
type BrainData = { documents: Doc[]; answer_available: boolean; engine: string };
type BrainResult = { mode: string; answer: string | null; status?: string; evidence: { id: string; title: string; content: string; ordinal: number }[] };

export function BrainPage({ user }: { user: User }) {
  const resource = useResource<BrainData>("/brain");
  const action = useAction(resource.retry);
  const queryAction = useAction();
  const [question, setQuestion] = useState("");
  const [answerMode, setAnswerMode] = useState("search");
  const [result, setResult] = useState<BrainResult | null>(null);
  const [upload, setUpload] = useState(false);
  const [deleteDoc, setDeleteDoc] = useState<Doc | null>(null);
  const live = resource.data?.answer_available && user.permissions.includes("recommend");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setResult(null);
    const response = await queryAction.run(() => post<BrainResult>("/brain/query", { question, mode: live ? answerMode : "search" }));
    if (response) setResult(response);
  }

  return <>
    <PageHeader title="AI Business Brain" description="Search company knowledge and trace answers to source documents."
      action={user.permissions.includes("write") && <Button variant="primary" onClick={() => setUpload(true)}><UploadCloud size={16}/> Add document</Button>}/>
    {resource.error && <ErrorState message={resource.error} retry={resource.retry}/>}
    {action.message && <Notice>{action.message}</Notice>}
    {!upload && !deleteDoc && action.error && <ErrorState message={action.error}/>}
    <section className="panel content-panel brain-panel">
      <header className="panel-heading"><div className="inline-icon"><span className="metric-icon blue"><BrainCircuit size={19}/></span>
        <div><h2>Query workspace knowledge</h2><p>{live ? "Search documents or generate an evidence-backed answer." : "Search authorized excerpts from workspace documents."}</p></div></div>
        <Pill tone={live ? "green" : "blue"}>{live ? "OpenAI configured" : "Evidence search"}</Pill></header>
      <form className="panel-body form-stack" onSubmit={submit}>
        <label>Business question<textarea value={question} onChange={(event) => setQuestion(event.target.value)} required minLength={3} maxLength={600}
          placeholder="What does our playbook say about customer reactivation?"/></label>
        <div className="form-actions">
          {live && <select className="field" aria-label="Query mode" value={answerMode} onChange={(event) => setAnswerMode(event.target.value)}>
            <option value="search">Evidence search</option><option value="answer">Generate answer</option></select>}
          <Button variant="primary" disabled={queryAction.busy}><Sparkles size={15}/>{queryAction.busy ? "Searching…" : "Query documents"}</Button>
        </div>
      </form>
      {queryAction.error && <div className="panel-body"><ErrorState message={queryAction.error}/></div>}
      {result && <div className="panel-body resource-result">
        {result.answer && <div className="answer-box"><Pill tone="violet">{result.status === "insufficient_evidence" ? "Insufficient evidence" : "AI-generated answer"}</Pill><p>{result.answer}</p></div>}
        {result.evidence.length ? <><h3>Source excerpts</h3>{result.evidence.map((item) => <article className="evidence-card" key={item.id}>
          <div className="inline-icon"><BookOpen size={16}/><strong>{item.title}</strong><Pill>Passage {item.ordinal}</Pill></div><p>{item.content}</p>
        </article>)}</> : <Empty title="No matching evidence" description="Try a specific term or upload a relevant document."/>}
      </div>}
    </section>
    <section className="panel content-panel">
      <header className="panel-heading"><div><h2>Source documents</h2><p>Indexed text files and passage provenance.</p></div></header>
      {resource.loading ? <Loading/> : resource.data?.documents.length ? <Table headers={["Document", "Passages", "Index", "Added", ""]}>
        {resource.data.documents.map((item) => <tr key={item.id}><td><div className="inline-icon"><FileText size={16}/>{item.title}</div></td>
          <td>{item.passages}</td><td><Pill>{item.embedded ? "Text + vector" : "Text"}</Pill></td><td>{dateLabel(item.created_at)}</td>
          <td>{user.permissions.includes("write") && <button className="icon-button" aria-label={`Remove ${item.title}`} onClick={() => setDeleteDoc(item)}><Trash2 size={17}/></button>}</td>
        </tr>)}
      </Table> : <Empty title="No documents yet" description="Upload a .txt or .md file to search company knowledge."/>}
    </section>
    {upload && <Modal title="Add a source document" close={() => setUpload(false)}>
      {action.error && <ErrorState message={action.error}/>}
      <form className="form-stack" onSubmit={async (event) => {
        event.preventDefault();
        const body = new FormData(event.currentTarget);
        body.set("semantic", String(body.get("semantic") === "on"));
        const uploaded = await action.run(() => api<{ duplicate: boolean }>("/brain/documents", { method: "POST", body }),
          (value) => value.duplicate ? "This document is already indexed." : "Document indexed successfully.");
        if (uploaded) setUpload(false);
      }}>
        <label>Text document<input required type="file" name="file" accept=".txt,.md,text/plain,text/markdown"/><small>UTF-8 text or Markdown, up to 120 KB.</small></label>
        {live && <label className="checkbox"><input type="checkbox" name="semantic"/>Create embeddings with OpenAI</label>}
        <Button variant="primary" disabled={action.busy}><UploadCloud size={16}/>{action.busy ? "Indexing…" : "Index document"}</Button>
      </form>
    </Modal>}
    {deleteDoc && <Modal title="Remove source document" close={() => setDeleteDoc(null)}>
      {action.error && <ErrorState message={action.error}/>}
      <p className="modal-copy">Remove {deleteDoc.title} and its indexed passages from the workspace?</p>
      <Button variant="danger" disabled={action.busy} onClick={async () => {
        const removed = await action.run(() => api("/brain/documents/" + deleteDoc.id, { method: "DELETE" }), "Document removed.");
        if (removed) setDeleteDoc(null);
      }}>Remove document</Button>
    </Modal>}
  </>;
}

type Customer = { id: string; name: string; email: string | null; segment: string; contact_opt_in: boolean; order_count: number; lifetime_cents: number; last_order: string | null };

export function CustomersPage({ user, navigate }: { user: User; navigate: (page: string) => void }) {
  const resource = useResource<Customer[]>("/customers");
  const [query, setQuery] = useState("");
  const rows = resource.data?.filter((row) => [row.name, row.email, row.segment].some((value) => value?.toLowerCase().includes(query.toLowerCase())));
  return <>
    <PageHeader title="Customer Intelligence" description="Review customer segments, purchase history, and outreach consent."
      action={user.permissions.includes("write") && <Button variant="primary" onClick={() => navigate("imports")}><UploadCloud size={16}/> Import customers</Button>}/>
    <section className="panel content-panel">
      <header className="panel-heading"><div><h2>Customer directory</h2><p>Purchase values reflect recorded orders.</p></div><input className="field panel-search" placeholder="Search customers" aria-label="Search customers" value={query} onChange={(event) => setQuery(event.target.value)}/></header>
      {resource.error && <ErrorState message={resource.error} retry={resource.retry}/>}
      {resource.loading ? <Loading/> : rows?.length ? <Table headers={["Customer", "Segment", "Last order", "Orders", "Recorded lifetime value", "Outreach consent"]}>
        {rows.map((row) => <tr key={row.id}><td><div className="item-name"><span className="item-icon blue"><UsersRound size={16}/></span><span><strong>{row.name}</strong><small>{row.email ?? "—"}</small></span></div></td>
          <td><Pill>{row.segment}</Pill></td><td>{dateLabel(row.last_order)}</td><td>{row.order_count}</td>
          <td className="table-value">{money(row.lifetime_cents, user.currency)}</td><td><Pill tone={row.contact_opt_in ? "green" : "muted"}>{row.contact_opt_in ? "Opted in" : "Not recorded"}</Pill></td></tr>)}
      </Table> : <Empty title="No matching customers" description="Customer CSV imports populate this directory."/>}
    </section>
  </>;
}

type Finance = {
  invoices: { id: string; external_id: string; customer: string | null; amount_cents: number; issued_on: string; due_on: string; paid_on: string | null }[];
  expenses: { id: string; external_id: string; vendor: string; category: string; amount_cents: number; spent_on: string }[];
};

export function FinancePage({ user, navigate }: { user: User; navigate: (page: string) => void }) {
  const resource = useResource<Finance>("/finance");
  const [tab, setTab] = useState<"invoices" | "expenses">("invoices");
  const today = new Date().toISOString().slice(0, 10);
  return <>
    <PageHeader title="Finance Intelligence" description="Track invoices, receivables, and recorded expenses."
      action={user.permissions.includes("write") && <Button variant="primary" onClick={() => navigate("imports")}><UploadCloud size={16}/> Import financial data</Button>}/>
    {resource.error && <ErrorState message={resource.error} retry={resource.retry}/>}
    <section className="panel content-panel">
      <header className="panel-heading"><div><h2>Financial records</h2><p>Values reflect CSV imports in the workspace currency.</p></div>
        <div className="segmented">{(["invoices", "expenses"] as const).map((option) => <button key={option} aria-pressed={option === tab} onClick={() => setTab(option)}>{option}</button>)}</div>
      </header>
      {resource.loading ? <Loading/> : !resource.data?.[tab].length ? <Empty title={`No ${tab} recorded`} description="Import financial records to populate this view." icon={<CircleDollarSign size={21}/>}/> :
        tab === "invoices" ? <Table headers={["Invoice", "Customer", "Issued", "Due", "Amount", "Status"]}>
          {resource.data.invoices.map((row) => <tr key={row.id}><td className="table-value">{row.external_id}</td><td>{row.customer ?? "—"}</td>
            <td>{dateLabel(row.issued_on)}</td><td>{dateLabel(row.due_on)}</td><td className="table-value">{money(row.amount_cents, user.currency)}</td>
            <td><Pill tone={row.paid_on ? "green" : row.due_on < today ? "red" : "blue"}>{row.paid_on ? "Paid" : row.due_on < today ? "Overdue" : "Open"}</Pill></td></tr>)}
        </Table> : <Table headers={["Expense", "Vendor", "Category", "Date", "Amount"]}>
          {resource.data.expenses.map((row) => <tr key={row.id}><td className="table-value">{row.external_id}</td><td>{row.vendor}</td>
            <td>{row.category}</td><td>{dateLabel(row.spent_on)}</td><td className="table-value">{money(row.amount_cents, user.currency)}</td></tr>)}
        </Table>}
    </section>
  </>;
}
