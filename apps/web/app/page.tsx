"use client";

import { Dashboard } from "@/components/dashboard";
import { WorkspaceApp } from "@/components/shell";
import { WorkspacePage } from "@/components/workspace-pages";

export default function Home() {
  return <WorkspaceApp renderPage={(page, user, navigate, changeUser) =>
    page === "overview" ? <Dashboard user={user} navigate={navigate}/> :
      <WorkspacePage page={page} user={user} navigate={navigate} changeUser={changeUser}/>
  }/>;
}
