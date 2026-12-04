import {
  Activity,
  Bot,
  CalendarClock,
  CheckCheck,
  ChevronDown,
  LayoutDashboard,
  LogOut,
  Plug,
  Settings,
  Workflow,
} from "lucide-react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useEffect, useState } from "react";
import { useAuth } from "../App";
import { getApiHealth } from "../lib/api";

const primaryLinks = [
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/workflows", label: "Workflows", icon: Workflow },
  { to: "/create-with-ai", label: "AI workflow", icon: Bot },
  { to: "/executions", label: "Executions", icon: Activity },
  { to: "/approvals", label: "Approvals", icon: CheckCheck },
  { to: "/schedules", label: "Schedules", icon: CalendarClock },
];

export default function AppShell() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [apiOnline, setApiOnline] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    getApiHealth()
      .then(() => { if (active) setApiOnline(true); })
      .catch(() => { if (active) setApiOnline(false); });
    return () => { active = false; };
  }, [location.pathname]);

  async function logout() {
    try {
      await signOut();
      navigate("/login", { replace: true });
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "The server could not confirm sign out.";
      navigate("/login", {
        replace: true,
        state: { notice: `You were signed out locally, but server sign out could not be confirmed: ${message}` },
      });
    }
  }

  const title = location.pathname.startsWith("/workflows")
    ? location.pathname.includes("builder") || location.pathname.includes("new")
      ? "Workflow builder"
      : "Workflow library"
    : primaryLinks.find((link) =>
        link.end ? location.pathname === "/" : location.pathname.startsWith(link.to),
      )?.label ?? (location.pathname === "/settings" ? "Settings" : "Integrations");

  return (
    <div className="app-frame">
      <aside className="sidebar">
        <NavLink to="/" className="brand">
          <span className="brand-mark"><Workflow size={19} /></span>
          <span>taskflow<span className="brand-dot">.</span></span>
        </NavLink>
        <div className="workspace-switch">
          <span className="workspace-avatar">{user?.display_name.slice(0, 1).toUpperCase()}</span>
          <span className="workspace-label">
            <strong>Personal workspace</strong>
            <small>Personal space</small>
          </span>
          <ChevronDown size={14} />
        </div>
        <p className="nav-caption">WORKSPACE</p>
        <nav className="side-nav" aria-label="Main navigation">
          {primaryLinks.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
              <Icon size={17} strokeWidth={1.8} />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <p className="nav-caption nav-caption-lower">MANAGE</p>
        <nav className="side-nav" aria-label="Management">
          <NavLink to="/integrations" className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
            <Plug size={17} strokeWidth={1.8} /><span>Integrations</span>
          </NavLink>
          <NavLink to="/settings" className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
            <Settings size={17} strokeWidth={1.8} /><span>Settings</span>
          </NavLink>
        </nav>
        <div className="sidebar-bottom">
          <button type="button" className="profile-button" onClick={logout}>
            <span className="profile-avatar">{user?.display_name.slice(0, 1).toUpperCase()}</span>
            <span className="profile-copy"><strong>{user?.display_name}</strong><small>{user?.email}</small></span>
            <LogOut size={15} />
          </button>
        </div>
      </aside>
      <div className="main-column">
        <header className="topbar">
          <div className="mobile-brand"><Workflow size={18} /> taskflow<span className="brand-dot">.</span></div>
          <div className="breadcrumbs"><span>Workspace</span><span className="breadcrumb-sep">/</span><strong>{title}</strong></div>
          <div className="topbar-right">
            <span className={`live-indicator${apiOnline === false ? " offline" : ""}`}><i />{apiOnline === null ? "Checking API" : apiOnline ? "API connected" : "API unavailable"}</span>
            <button type="button" className="avatar-button" onClick={() => navigate("/settings")} aria-label="Open profile settings">
              {user?.display_name.slice(0, 1).toUpperCase()}
            </button>
          </div>
        </header>
        <main className="page-main"><Outlet /></main>
      </div>
      <nav className="mobile-nav" aria-label="Mobile navigation">
        {primaryLinks.slice(0, 5).map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} aria-label={label} className={({ isActive }) => `mobile-nav-link${isActive ? " active" : ""}`}>
            <Icon size={18} /><span>{label === "Overview" ? "Home" : label.split(" ")[0]}</span>
          </NavLink>
        ))}
        <NavLink to="/settings" aria-label="Settings" className={({ isActive }) => `mobile-nav-link${isActive ? " active" : ""}`}>
          <Settings size={18} /><span>Settings</span>
        </NavLink>
      </nav>
    </div>
  );
}
