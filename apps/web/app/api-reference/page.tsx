import Link from "next/link";
import { ArrowLeft, Braces, Code2 } from "lucide-react";
import { Brand } from "@/components/common";

export default function ApiReference() {
  return <main className="reference-page">
    <Link className="section-link" href="/#settings"><ArrowLeft size={16}/> Workspace settings</Link>
    <Brand/>
    <section className="panel content-panel">
      <header className="panel-heading"><div><h1>GrowthOS API reference</h1><p>Version 0.1.0 · JSON over HTTPS</p></div><span className="metric-icon blue"><Code2 size={19}/></span></header>
      <div className="panel-body reference-content">
        <p>Authenticate through <code>POST /api/auth/login</code> and reuse the session cookie. Reads use the active organization. Write requests require the <code>X-GrowthOS-Request: 1</code> header and an authorized role.</p>
        <a className="button button-primary" href="/api/openapi.json" target="_blank" rel="noreferrer"><Braces size={16}/> Open OpenAPI schema</a>
        <dl>
          <div><dt>Executive metrics</dt><dd><code>GET /api/dashboard?days=30</code></dd></div>
          <div><dt>CSV imports</dt><dd><code>POST /api/imports/{"{kind}"}</code> as multipart form data</dd></div>
          <div><dt>Workspace knowledge</dt><dd><code>POST /api/brain/query</code></dd></div>
          <div><dt>Revenue scan</dt><dd><code>POST /api/opportunities/scan</code></dd></div>
          <div><dt>Workflow runs</dt><dd><code>POST /api/workflows/reactivation/run</code></dd></div>
          <div><dt>Approval decision</dt><dd><code>POST /api/approvals/{"{id}"}/decision</code></dd></div>
        </dl>
      </div>
    </section>
  </main>;
}
