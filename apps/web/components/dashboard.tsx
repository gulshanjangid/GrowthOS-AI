"use client";

import { useEffect, useState } from "react";
import {
  Activity, ArrowDownRight, ArrowRight, ArrowUpRight, CalendarDays, ChevronDown, CircleDollarSign,
  CreditCard, FileWarning, Import, ReceiptText, Sparkles, Target, TrendingUp, UsersRound,
} from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, dateLabel, money, type DashboardData, type Opportunity, type User } from "@/lib/api";
import { Button } from "./ui/button";
import { Empty, ErrorState, Loading, PageHeader, Pill, SectionLink, Table } from "./common";

const metrics = [
  { key: "revenue", label: "Total Revenue", icon: CircleDollarSign, tone: "blue" },
  { key: "expenses", label: "Total Expenses", icon: CreditCard, tone: "violet" },
  { key: "profit", label: "Net Profit", icon: TrendingUp, tone: "green" },
  { key: "leads", label: "New Leads", icon: UsersRound, tone: "cyan" },
] as const;

const ruleIcons = {
  overdue_invoice: { icon: ReceiptText, tone: "red" },
  uncontacted_lead: { icon: Target, tone: "blue" },
  dormant_customer: { icon: UsersRound, tone: "violet" },
  duplicate_expense: { icon: FileWarning, tone: "amber" },
};

export function OpportunityName({ row }: { row: Opportunity }) {
  const { icon: Icon, tone } = ruleIcons[row.rule as keyof typeof ruleIcons] ?? { icon: Activity, tone: "blue" };
  return <div className="item-name"><span className={"item-icon " + tone}><Icon size={16}/></span><span><strong>{row.title}</strong><small>{row.detail}</small></span></div>;
}

export function Dashboard({ user, navigate }: { user: User; navigate: (page: string) => void }) {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [refreshing, setRefreshing] = useState(true);

  useEffect(() => {
    let active = true;
    api<DashboardData>("/dashboard?days=" + days)
      .then((value) => { if (active) { setData(value); setError(""); } })
      .catch((failure: Error) => { if (active) setError(failure.message); })
      .finally(() => { if (active) setRefreshing(false); });
    return () => { active = false; };
  }, [days, revision, user.org_id]);

  const currency = user.currency;
  return <>
    <PageHeader title="Executive Command Center"
      description="Monitor performance, spot revenue risks, and decide what to act on next."
      action={<>
        <label className="button button-secondary select-button"><CalendarDays size={16}/><span className="sr-only">Dashboard period</span>
          <select value={days} onChange={(event) => { setRefreshing(true); setDays(Number(event.target.value)); }}>
            <option value={30}>Last 30 days</option><option value={60}>Last 60 days</option><option value={90}>Last 90 days</option>
          </select><ChevronDown size={14}/></label>
        {user.permissions.includes("write") && <Button variant="primary" onClick={() => navigate("imports")}><Import size={16}/> Import data</Button>}
      </>}/>
    {error && <ErrorState message={error} retry={() => { setError(""); setRefreshing(true); setRevision(revision + 1); }}/>}
    {!data && !error && <Loading label="Loading business metrics"/>}
    {data && <div className="dashboard-content" aria-busy={refreshing}>
      <div className="metrics-grid">
        {metrics.map(({ key, label, icon: Icon, tone }) => {
          const item = data.metrics[key];
          const change = item.change;
          const positive = key === "expenses" ? (change ?? 0) <= 0 : (change ?? 0) >= 0;
          const Arrow = (change ?? 0) >= 0 ? ArrowUpRight : ArrowDownRight;
          return <article className="panel metric-card" key={key}>
            <div className="metric-label"><span className={"metric-icon " + tone}><Icon size={18}/></span>{label}</div>
            <div className="metric-value">{key === "leads" ? item.value.toLocaleString() : money(item.value, currency)}</div>
            <div className="metric-compare">{change === null ? <span className="dim">No prior-period baseline</span> : <><span className={"change " + (positive ? "positive" : "negative")}><Arrow size={13}/>{Math.abs(change)}%</span><span>vs. previous period</span></>}</div>
          </article>;
        })}
      </div>
      <div className="dashboard-grid">
        <section className="panel chart-panel">
          <header className="panel-heading"><div><h2>Revenue performance</h2><p>Cash received and expenses over time</p></div>
            <div className="chart-legend"><span><i/>Revenue</span><span><i/>Expenses</span></div>
          </header>
          {(data.summary.invoices || data.summary.expense_records) ?
            <div className="performance-chart" role="img" aria-label="Area chart showing cash received and expenses by period">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.series} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="revenue-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#3977ff" stopOpacity={0.33}/><stop offset="100%" stopColor="#3977ff" stopOpacity={0.02}/></linearGradient>
                    <linearGradient id="expenses-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#8c77f5" stopOpacity={0.16}/><stop offset="100%" stopColor="#8c77f5" stopOpacity={0.01}/></linearGradient>
                  </defs>
                  <CartesianGrid stroke="#243047" strokeDasharray="4 5" vertical={false}/>
                  <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fill: "#8d9bb0", fontSize: 11 }} tickMargin={13} minTickGap={14} tickFormatter={(v: string) => dateLabel(v)}/>
                  <YAxis axisLine={false} tickLine={false} width={51} tick={{ fill: "#8d9bb0", fontSize: 11 }} tickMargin={8} tickCount={5} tickFormatter={(v: number) => money(v, currency, true)}/>
                  <Tooltip labelFormatter={(value) => dateLabel(String(value))} formatter={(value, name) => [money(Number(value), currency), name === "revenue" ? "Revenue" : "Expenses"]} contentStyle={{ background: "#172238", border: "1px solid #33425c", borderRadius: 10, fontSize: 12 }} itemStyle={{ color: "#e4ecfc" }}/>
                  <Area type="monotone" dataKey="revenue" stroke="#4d84ff" strokeWidth={2.7} fill="url(#revenue-fill)" activeDot={{ r: 5 }} isAnimationActive={false}/>
                  <Area type="monotone" dataKey="expenses" stroke="#9a85ff" strokeWidth={2.2} fill="url(#expenses-fill)" activeDot={{ r: 5 }} isAnimationActive={false}/>
                </AreaChart>
              </ResponsiveContainer>
            </div> : <Empty title="No financial records yet" description="Import invoices or expenses to see performance over time."/>}
        </section>
        <section className="panel briefing-panel">
          <span className="briefing-decoration" aria-hidden="true"/>
          <header className="briefing-heading"><span className="metric-icon blue"><Sparkles size={18}/></span><div><h2>Daily briefing</h2><p>{dateLabel(data.period.end, { weekday: "long", month: "long" })}</p></div></header>
          <div className="briefing-lines">
            <button onClick={() => navigate("lost-revenue")}><span className="brief-dot amber"/><span><strong>{data.summary.overdue_count ? money(data.summary.overdue_amount, currency) + " in overdue receivables" : "No overdue invoices"}</strong><small>{data.summary.overdue_count} open {data.summary.overdue_count === 1 ? "invoice needs" : "invoices need"} review.</small></span><ArrowRight size={14}/></button>
            <button onClick={() => navigate("approvals")}><span className="brief-dot violet"/><span><strong>{data.summary.pending} pending {data.summary.pending === 1 ? "approval" : "approvals"}</strong><small>Review actions prepared for your team.</small></span><ArrowRight size={14}/></button>
            <button onClick={() => navigate("customers")}><span className="brief-dot blue"/><span><strong>{data.summary.active_customers} of {data.summary.customers} customers active</strong><small>Customers who purchased in the last 45 days.</small></span><ArrowRight size={14}/></button>
          </div>
          <Button className="briefing-action" onClick={() => navigate("brain")}><Sparkles size={15}/> Open Business Brain <ArrowRight size={15}/></Button>
        </section>
        <section className="panel opportunities-panel">
          <header className="panel-heading"><div><h2>Priority opportunities</h2><p>Revenue signals that need attention</p></div><SectionLink onClick={() => navigate("lost-revenue")}>View all</SectionLink></header>
          {data.opportunities.length ? <Table headers={["Opportunity", "Priority", "Amount"]}>
            {data.opportunities.slice(0, 4).map((row) => <tr key={row.id}>
              <td><OpportunityName row={row}/></td>
              <td><Pill tone={row.priority === "high" ? "red" : row.priority === "medium" ? "amber" : "muted"}>{row.priority}</Pill></td>
              <td className="table-value">{row.amount_cents === null ? "—" : money(row.amount_cents, currency)}</td>
            </tr>)}
          </Table> : <Empty title="No open opportunities" description="Run a scan after adding records to identify revenue risks."/>}
        </section>
        <section className="panel pulse-panel">
          <header className="panel-heading"><div><h2>Operational pulse</h2><p>Work across your organization</p></div><span className="metric-icon green"><Activity size={18}/></span></header>
          <dl className="pulse-list">
            <div><dt>Open opportunities</dt><dd>{data.summary.opportunity_count}</dd></div>
            <div><dt>Awaiting approval</dt><dd>{data.summary.pending}</dd></div>
            <div><dt>Queued or running workflows</dt><dd>{data.summary.active_runs}</dd></div>
          </dl>
          <SectionLink onClick={() => navigate("workflows")}>View workflows</SectionLink>
        </section>
      </div>
    </div>}
  </>;
}
