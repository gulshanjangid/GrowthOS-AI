import { AlertCircle, ArrowUpRight, Check, LoaderCircle, Search, TrendingUp } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "./ui/button";

export function Brand() {
  return <div className="brand"><span className="brand-mark"><TrendingUp size={21} strokeWidth={2.45}/></span><span>GrowthOS<span className="brand-ai"> AI</span></span></div>;
}

export function Empty({ title, description, action, icon }: { title: string; description: string; action?: ReactNode; icon?: ReactNode }) {
  return <div className="empty"><span className="empty-icon">{icon ?? <Search size={21}/>}</span><strong>{title}</strong><p>{description}</p>{action}</div>;
}

export function ErrorState({ message, retry }: { message: string; retry?: () => void }) {
  return <div className="error-state" role="alert"><AlertCircle size={18}/><span>{message}</span>{retry && <Button onClick={retry}>Retry</Button>}</div>;
}

export function Loading({ label = "Loading workspace" }: { label?: string }) {
  return <div className="loading" role="status"><LoaderCircle size={20} className="spin"/>{label}</div>;
}

export function PageHeader({ title, description, action, eyebrow }: { title: string; description: string; action?: ReactNode; eyebrow?: string }) {
  return <div className="page-heading"><div>{eyebrow && <p className="eyebrow">{eyebrow}</p>}<h1>{title}</h1><p className="page-subtitle">{description}</p></div>{action && <div className="heading-actions">{action}</div>}</div>;
}

export function Pill({ children, tone = "muted" }: { children: ReactNode; tone?: string }) {
  return <span className={"pill pill-" + tone}>{children}</span>;
}

export function Notice({ children }: { children: ReactNode }) {
  return <div className="notice" role="status"><Check size={17}/>{children}</div>;
}

export function SectionLink({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return <button type="button" className="section-link" onClick={onClick}>{children}<ArrowUpRight size={15}/></button>;
}

export function Table({ headers, children }: { headers: string[]; children: ReactNode }) {
  return <div className="table-scroll"><table><thead><tr>{headers.map((header, index) => <th key={header || index}>{header}</th>)}</tr></thead><tbody>{children}</tbody></table></div>;
}
