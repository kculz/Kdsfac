import type { ReactNode } from "react";
import type { AdminSession } from "../types.js";

export function PlatformAdminShell({
  session,
  busy,
  message,
  onLogout,
  children,
}: {
  session: AdminSession | null;
  busy: boolean;
  message: string;
  onLogout: () => void;
  children: ReactNode;
}) {
  return (
    <div className="platform-admin-shell">
      <aside className="platform-admin-sidebar">
        <div className="platform-admin-brand">
          <span className="platform-admin-mark" aria-hidden="true">
            K
          </span>
          <div>
            <strong>KDSFAC</strong>
            <small>CONTROL PLANE</small>
          </div>
        </div>
        <div className="platform-admin-sidebar-copy">
          <span className="platform-admin-sidebar-kicker">
            GLOBAL OPERATIONS
          </span>
          <h2>One view of every kitchen.</h2>
          <p>Manage tenant access, payments and workspace provisioning.</p>
        </div>
        {session ? (
          <nav className="platform-admin-nav" aria-label="Platform navigation">
            <a className="is-current" href="#overview">
              <span aria-hidden="true">01</span>
              Overview
            </a>
            <a href="#tenants">
              <span aria-hidden="true">02</span>
              Tenant workspaces
            </a>
            <a href="#create-tenant">
              <span aria-hidden="true">03</span>
              Create a tenant
            </a>
          </nav>
        ) : (
          <div className="platform-admin-sidebar-note">
            <span className="platform-admin-security-dot" />
            <div>
              <strong>Protected access</strong>
              <span>Administrator sign-in is secured with MFA.</span>
            </div>
          </div>
        )}
        <div className="platform-admin-sidebar-bottom">
          <a
            className="platform-admin-portals"
            href={
              import.meta.env.VITE_MANAGER_URL ??
              (import.meta.env.DEV
                ? "http://localhost:5173"
                : "https://manager.kdsfac.co.zw")
            }
          >
            <span>Open Manager portal</span>
            <span aria-hidden="true">↗</span>
          </a>
          {session && (
            <div className="platform-admin-profile">
              <span className="platform-admin-avatar" aria-hidden="true">
                {session.admin.email.slice(0, 1).toUpperCase()}
              </span>
              <div className="platform-admin-profile-copy">
                <span>Signed in as</span>
                <strong>{session.admin.email}</strong>
              </div>
              <button
                type="button"
                className="platform-admin-signout"
                onClick={onLogout}
                disabled={busy}
              >
                Sign out
              </button>
            </div>
          )}
        </div>
      </aside>
      <main
        className={`platform-admin-main ${session ? "is-authenticated" : "is-unauthenticated"}`}
      >
        {session && (
          <div className="platform-admin-topbar">
            <div className="platform-admin-breadcrumb">
              <span>CONTROL PLANE</span>
              <span aria-hidden="true">/</span>
              <strong>Tenant management</strong>
            </div>
            <div className="platform-admin-session-state">
              <span className="platform-admin-session-dot" />
              Secure administrator session
            </div>
          </div>
        )}
        {children}
        <p className="platform-admin-status" role="status">
          {message}
        </p>
      </main>
    </div>
  );
}
