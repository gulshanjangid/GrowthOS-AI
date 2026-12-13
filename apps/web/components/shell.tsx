"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  Activity, ArrowDownToLine, ArrowRight, Bell, Bot, BrainCircuit, ChevronDown, ChevronsUpDown, ChevronRight,
  CircleHelp, Command, Database, FileCheck2, FlaskConical, LayoutDashboard, LogOut, Menu,
  Orbit, Plug, Radar, ReceiptText, Search, Settings2, Target, TrendingUp, UsersRound, Workflow, X,
} from "lucide-react";
import { api, ApiError, dateLabel, post, type User } from "@/lib/api";
import { Brand, Empty, ErrorState, Loading, Pill } from "./common";
import { Button } from "./ui/button";

const nav = [
  { label: "WORKSPACE", items: [
    { id: "overview", label: "Command Center", icon: LayoutDashboard },
    { id: "brain", label: "Business Brain", icon: BrainCircuit },
    { id: "growth", label: "Growth Engine", icon: TrendingUp },
    { id: "lost-revenue", label: "Lost Revenue Hunter", icon: Radar },
  ]},
  { label: "BUSINESS", items: [
    { id: "sales", label: "Sales CRM", icon: Target },
    { id: "customers", label: "Customers", icon: UsersRound },
    { id: "finance", label: "Finance", icon: ReceiptText },
  ]},
  { label: "AUTOMATION", items: [
    { id: "agents", label: "AI Workforce", icon: Bot },
    { id: "workflows", label: "Workflows", icon: Workflow },
    { id: "approvals", label: "Approvals", icon: FileCheck2 },
  ]},
  { label: "ADMINISTRATION", items: [
    { id: "imports", label: "Data Imports", icon: Database },
    { id: "integrations", label: "Integrations", icon: Plug },
    { id: "settings", label: "Settings", icon: Settings2 },
  ]},
];
const destinations = nav.flatMap((group) => group.items);

type Notification = { id: string; title: string; description: string; target: string; created_at: string; read: boolean };
type Mode = "login" | "signup" | "invite";

function initials(name: string) {
  return name.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("");
}

export function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const current = dialog.current;
    current?.showModal();
    return () => { current?.close(); };
  }, []);
  return <dialog ref={dialog} className="modal" aria-label={title} onCancel={(event) => { event.preventDefault(); close(); }} onClick={(event) => {
    if (event.target === dialog.current) {
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
    }
  }}>
    <header className="modal-header"><h2>{title}</h2><button className="icon-button" onClick={close} aria-label="Close dialog"><X size={19}/></button></header>
    {children}
  </dialog>;
}

export function WorkspaceApp({ renderPage }: { renderPage: (page: string, user: User, navigate: (page: string) => void, changeUser: (user: User) => void) => ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [bootError, setBootError] = useState("");
  const [demoAvailable, setDemoAvailable] = useState(false);
  const [page, setPage] = useState("overview");
  const [mode, setMode] = useState<Mode>("login");
  const [inviteToken, setInviteToken] = useState("");
  const [mobile, setMobile] = useState(false);
  const [menu, setMenu] = useState<"workspace" | "account" | "notifications" | null>(null);
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState("");
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [notificationsError, setNotificationsError] = useState("");
  const [pending, setPending] = useState(0);
  const [sessionError, setSessionError] = useState("");

  const start = useCallback(async () => {
    setLoading(true);
    setBootError("");
    try {
      const invitation = new URL(window.location.href).searchParams.get("invite");
      if (invitation) {
        setInviteToken(invitation);
        setMode("invite");
        return;
      }
      const config = await api<{ demo_enabled: boolean }>("/auth/config");
      setDemoAvailable(config.demo_enabled);
      try {
        setUser(await api<User>("/auth/me"));
      } catch (failure) {
        if (!(failure instanceof ApiError) || failure.status !== 401) throw failure;
        if (config.demo_enabled && localStorage.getItem("growthos-signed-out") !== "1") {
          await post("/auth/demo");
          setUser(await api<User>("/auth/me"));
        }
      }
    } catch (failure) {
      setBootError((failure as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void start();
  }, [start]);

  useEffect(() => {
    function readRoute() {
      const fragment = window.location.hash.slice(1);
      setPage(destinations.some((item) => item.id === fragment) ? fragment : "overview");
      setMobile(false);
      setMenu(null);
    }
    readRoute();
    window.addEventListener("hashchange", readRoute);
    return () => window.removeEventListener("hashchange", readRoute);
  }, []);

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && user) {
        event.preventDefault();
        setSearch((value) => !value);
        setQuery("");
      }
      if (event.key === "Escape") { setMobile(false); setMenu(null); }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [user]);

  const refresh = useCallback(() => {
    if (!user) return;
    api<Notification[]>("/notifications").then((value) => { setNotifications(value); setNotificationsError(""); }).catch((failure: Error) => setNotificationsError(failure.message));
    api<{ summary: { pending: number } }>("/dashboard").then((value) => setPending(value.summary.pending)).catch(() => undefined);
  }, [user]);

  useEffect(() => { refresh(); }, [refresh, page]);
  useEffect(() => {
    window.addEventListener("growthos:refresh", refresh);
    return () => window.removeEventListener("growthos:refresh", refresh);
  }, [refresh]);

  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: PointerEvent) => {
      if (!(event.target as HTMLElement).closest("[data-popover]")) setMenu(null);
    };
    window.addEventListener("pointerdown", dismiss);
    return () => window.removeEventListener("pointerdown", dismiss);
  }, [menu]);

  function navigate(destination: string) {
    window.location.hash = destination === "overview" ? "" : destination;
    setPage(destination);
    setMenu(null);
    setMobile(false);
    setSearch(false);
    window.scrollTo(0, 0);
  }

  async function signOut(next: Mode = "login") {
    setSessionError("");
    try {
      await post("/auth/logout");
      localStorage.setItem("growthos-signed-out", "1");
      setUser(null);
      setMode(next);
      setMenu(null);
      navigate("overview");
    } catch (failure) { setSessionError((failure as Error).message); }
  }

  async function switchOrg(org_id: string) {
    setSessionError("");
    try {
      await post("/auth/switch", { org_id });
      setUser(await api<User>("/auth/me"));
      navigate("overview");
    } catch (failure) { setSessionError((failure as Error).message); }
  }

  if (loading || bootError || !user) {
    return <div className="auth-shell"><div className="auth-brand"><Brand/></div>
      {loading ? <Loading label="Opening GrowthOS workspace"/> : bootError ? <ErrorState message={bootError} retry={start}/> :
        <AuthScreen mode={mode} setMode={setMode} inviteToken={inviteToken} demoAvailable={demoAvailable} onSuccess={async () => {
          setUser(await api<User>("/auth/me"));
          localStorage.removeItem("growthos-signed-out");
          if (inviteToken) { window.history.replaceState(null, "", "/"); setInviteToken(""); }
          navigate("overview");
        }}/>}
    </div>;
  }

  const current = destinations.find((item) => item.id === page) ?? destinations[0];
  const unread = notifications.filter((item) => !item.read).length;
  const searchResults = destinations.filter((item) => item.label.toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="app-shell">
    <a className="skip-nav" href="#main-content" onClick={(event) => { event.preventDefault(); document.getElementById("main-content")?.focus(); }}>Skip to main content</a>
    {mobile && <button className="mobile-overlay" aria-label="Close navigation" onClick={() => setMobile(false)}/>}
    <aside className={"sidebar" + (mobile ? " sidebar-open" : "")} aria-label="Workspace navigation">
      <a className="sidebar-brand" href="#" onClick={(event) => { event.preventDefault(); navigate("overview"); }} aria-label="GrowthOS AI command center"><Brand/></a>
      <div className="workspace-wrapper" data-popover>
        <button className="workspace-select" onClick={() => setMenu(menu === "workspace" ? null : "workspace")} aria-expanded={menu === "workspace"}>
          <span className="workspace-avatar"><Orbit size={18}/></span><span className="workspace-name"><strong>{user.organization}</strong><small>{user.demo ? "Demo workspace" : user.role + " workspace"}</small></span><ChevronsUpDown className="workspace-chevron" size={15}/>
        </button>
        {menu === "workspace" && <div className="popover workspace-popover">
          {user.workspaces.map((entry) => <button key={entry.org_id} onClick={() => void switchOrg(entry.org_id)}>{entry.name}{entry.org_id === user.org_id && <span className="live-dot"/>}</button>)}
          {user.demo && <button onClick={() => void signOut("signup")}>Create your workspace<ArrowRight size={15}/></button>}
        </div>}
      </div>
      <nav className="nav-list">
        {nav.map((group) => <div className="nav-group" key={group.label}>
          <p>{group.label}</p>
          {group.items.map(({ id, label, icon: Icon }) => <a key={id} href={id === "overview" ? "#" : "#" + id} onClick={(event) => { event.preventDefault(); navigate(id); }} aria-current={page === id ? "page" : undefined} className={page === id ? "nav-active" : ""}>
            <Icon size={17}/><span>{label}</span>{id === "approvals" && pending > 0 && <small className="nav-count">{pending}</small>}
          </a>)}
        </div>)}
      </nav>
      <div className="sidebar-footer"><span className="live-dot"/><span>Workspace online</span><Activity size={14}/></div>
    </aside>
    <div className="shell-body">
      <header className="topbar">
        <div className="breadcrumbs"><button className="icon-button mobile-menu" onClick={() => setMobile(!mobile)} aria-label="Open navigation"><Menu size={21}/></button><span className="crumb-root">Workspace</span><ChevronRight size={14} className="crumb-divider"/><strong>{current.label}</strong></div>
        <div className="top-tools">
          <button className="quick-search" aria-label="Search workspace" onClick={() => { setSearch(true); setQuery(""); }}><Search size={16}/><span>Search workspace</span><kbd><Command size={11}/> K</kbd></button>
          {user.demo && <span className="demo-badge"><FlaskConical size={13}/><span>Demo mode</span></span>}
          <div className="top-popover-anchor" data-popover>
            <button className="icon-button bell-button" aria-label="Notifications" aria-expanded={menu === "notifications"} onClick={() => { setMenu(menu === "notifications" ? null : "notifications"); refresh(); }}>
              <Bell size={19}/>{unread > 0 && <i/>}
            </button>
            {menu === "notifications" && <div className="popover notifications-popover"><header><strong>Notifications</strong><Pill tone="blue">{unread} unread</Pill></header>
              {notificationsError ? <ErrorState message={notificationsError} retry={refresh}/> : !notifications.length ?
                <Empty title="You're all caught up" description="Workflow and approval updates appear here."/> :
                notifications.map((item) => <button key={item.id} className="notification-item" onClick={async () => {
                  try { if (!item.read) await post("/notifications/" + item.id + "/read"); navigate(item.target); refresh(); }
                  catch (failure) { setNotificationsError((failure as Error).message); }
                }}><span className={item.read ? "dim" : "live-dot"}/><span><strong>{item.title}</strong><small>{item.description}</small><small>{dateLabel(item.created_at)}</small></span></button>)}
            </div>}
          </div>
          <span className="top-divider"/>
          <div className="top-popover-anchor" data-popover>
            <button className="account-button" onClick={() => setMenu(menu === "account" ? null : "account")} aria-label="Account menu" aria-expanded={menu === "account"}>
              <span className="profile-avatar">{initials(user.name)}</span><span className="account-name"><strong>{user.name}</strong><small>{user.role}</small></span><ChevronDown size={13}/>
            </button>
            {menu === "account" && <div className="popover account-popover">
              <button onClick={() => navigate("settings")}><Settings2 size={16}/>Workspace settings</button>
              {user.demo && <button onClick={() => void signOut("signup")}><CircleHelp size={16}/>Create a workspace</button>}
              <button onClick={() => void signOut()}><LogOut size={16}/>Sign out</button>
            </div>}
          </div>
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className="main-content">
        {sessionError && <ErrorState message={sessionError}/>}
        <div key={user.org_id + ":" + page}>{renderPage(page, user, navigate, setUser)}</div>
      </main>
    </div>
    {search && <Modal title="Search workspace" close={() => setSearch(false)}>
      <label className="search-input"><Search size={19}/><input autoFocus placeholder="Search pages…" value={query} onChange={(event) => setQuery(event.target.value)}/></label>
      <div className="search-results">{searchResults.length ? searchResults.map(({ id, icon: Icon, label }) => <button key={id} onClick={() => navigate(id)}><Icon size={18}/>{label}<ArrowRight size={15}/></button>) : <Empty title="No pages found" description="Try another page name."/>}</div>
    </Modal>}
  </div>;
}

function AuthScreen({ mode, setMode, inviteToken, demoAvailable, onSuccess }: {
  mode: Mode; setMode: (mode: Mode) => void; inviteToken: string; demoAvailable: boolean; onSuccess: () => Promise<void>;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const path = mode === "signup" ? "/auth/signup" : mode === "invite" ? "/team/accept" : "/auth/login";
      await post(path, mode === "invite" ? { ...fields, token: inviteToken } : fields);
      await onSuccess();
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  async function demo() {
    setBusy(true);
    setError("");
    try { await post("/auth/demo"); await onSuccess(); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="panel auth-card">
    <span className="metric-icon blue"><Orbit size={23}/></span>
    <h1>{mode === "signup" ? "Create your workspace" : mode === "invite" ? "Join your team" : "Welcome to GrowthOS"}</h1>
    <p>{mode === "signup" ? "Set up a private organization for your business data." : mode === "invite" ? "Use the email address that received the invitation." : "Sign in to your business workspace."}</p>
    {error && <ErrorState message={error}/>}
    <form key={mode} className="form-stack" onSubmit={submit}>
      {mode !== "login" && <label>Full name<input required name="name" autoComplete="name" minLength={2} maxLength={100}/></label>}
      {mode === "signup" && <label>Organization name<input required name="organization" autoComplete="organization" minLength={2} maxLength={120}/></label>}
      <label>Work email<input required name="email" type="email" autoComplete="email"/></label>
      <label>Password<input required name="password" type="password" aria-label="Password" aria-describedby={mode === "login" ? undefined : "password-hint"} autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={mode === "login" ? 1 : 12} maxLength={256}/>{mode !== "login" && <small id="password-hint">Use at least 12 characters for a new account.</small>}</label>
      <Button variant="primary" disabled={busy}>{mode === "signup" ? "Create workspace" : mode === "invite" ? "Accept invitation" : "Sign in"}<ArrowRight size={16}/></Button>
    </form>
    {mode !== "invite" && <div className="auth-actions"><button className="section-link" onClick={() => { setError(""); setMode(mode === "login" ? "signup" : "login"); }}>{mode === "login" ? "Create an account" : "Back to sign in"}</button>
      {demoAvailable && <button className="section-link" disabled={busy} onClick={demo}>Open demo<ArrowDownToLine size={14}/></button>}
    </div>}
  </section>;
}
