"use client";

import type { User } from "@/lib/api";
import { IntegrationsPage, SalesPage, SettingsPage } from "./admin-pages";
import { BrainPage, CustomersPage, FinancePage, ImportsPage, RevenuePage } from "./data-pages";
import { AgentsPage, ApprovalsPage, WorkflowsPage } from "./operations-pages";

export function WorkspacePage({ page, user, navigate, changeUser }: {
  page: string; user: User; navigate: (page: string) => void; changeUser: (user: User) => void;
}) {
  switch (page) {
    case "brain": return <BrainPage user={user}/>;
    case "growth": return <RevenuePage user={user} growth navigate={navigate}/>;
    case "lost-revenue": return <RevenuePage user={user} navigate={navigate}/>;
    case "sales": return <SalesPage user={user}/>;
    case "customers": return <CustomersPage user={user} navigate={navigate}/>;
    case "finance": return <FinancePage user={user} navigate={navigate}/>;
    case "agents": return <AgentsPage navigate={navigate}/>;
    case "workflows": return <WorkflowsPage user={user} navigate={navigate}/>;
    case "approvals": return <ApprovalsPage user={user} navigate={navigate}/>;
    case "imports": return <ImportsPage user={user}/>;
    case "integrations": return <IntegrationsPage/>;
    case "settings": return <SettingsPage user={user} changeUser={changeUser}/>;
    default: return null;
  }
}
