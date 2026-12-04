import { createContext, lazy, Suspense, useContext, useEffect, useMemo, useState } from "react";
import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import AppShell from "./components/AppShell";
import {
  apiRequest,
  setAccessToken,
  type User,
} from "./lib/api";

const AuthPage = lazy(() => import("./pages/AuthPage"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const WorkflowLibraryPage = lazy(() => import("./pages/WorkflowLibraryPage"));
const WorkflowBuilderPage = lazy(() => import("./pages/WorkflowBuilderPage"));
const WorkflowDetailPage = lazy(() => import("./pages/WorkflowDetailPage"));
const ActivityPages = lazy(() => import("./pages/ActivityPages"));
const SettingsPages = lazy(() => import("./pages/SettingsPages"));

interface AuthContextValue {
  user: User | null;
  ready: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  register: (email: string, displayName: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  updateUser: (user: User) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside the application.");
  return context;
}

interface AuthPayload {
  data: { access_token: string; user: User };
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest<AuthPayload>("/auth/refresh", { method: "POST" })
      .then(({ data }) => {
        if (!active) return;
        setAccessToken(data.access_token);
        setUser(data.user);
      })
      .catch(() => {
        if (active) {
          setAccessToken(null);
          setUser(null);
        }
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      ready,
      signIn: async (email, password) => {
        const { data } = await apiRequest<AuthPayload>("/auth/login", {
          method: "POST",
          body: JSON.stringify({ email, password }),
        });
        setAccessToken(data.access_token);
        setUser(data.user);
      },
      register: async (email, displayName, password) => {
        const { data } = await apiRequest<AuthPayload>("/auth/register", {
          method: "POST",
          body: JSON.stringify({
            email,
            display_name: displayName,
            password,
          }),
        });
        setAccessToken(data.access_token);
        setUser(data.user);
      },
      signOut: async () => {
        try {
          await apiRequest("/auth/logout", { method: "POST" });
        } finally {
          setAccessToken(null);
          setUser(null);
        }
      },
      updateUser: setUser,
    }),
    [user, ready],
  );

  return (
    <AuthContext.Provider value={value}>
      <Suspense fallback={<div className="auth-loading" role="status"><span className="spinner" />Loading page...</div>}>
        <Routes>
          <Route path="/login" element={<AuthPage />} />
          <Route path="/register" element={<AuthPage register />} />
          <Route element={<RequireAuth />}>
            <Route element={<AppShell />}>
              <Route index element={<DashboardPage />} />
              <Route path="workflows" element={<WorkflowLibraryPage />} />
              <Route path="workflows/new" element={<WorkflowBuilderPage />} />
              <Route path="workflows/:workflowId" element={<WorkflowDetailPage />} />
              <Route
                path="workflows/:workflowId/builder"
                element={<WorkflowBuilderPage />}
              />
              <Route path="create-with-ai" element={<WorkflowBuilderPage aiMode />} />
              <Route path="executions" element={<ActivityPages page="executions" />} />
              <Route
                path="executions/:workflowId/:executionId"
                element={<ActivityPages page="execution-detail" />}
              />
              <Route path="approvals" element={<ActivityPages page="approvals" />} />
              <Route path="schedules" element={<ActivityPages page="schedules" />} />
              <Route path="integrations" element={<SettingsPages page="integrations" />} />
              <Route path="settings" element={<SettingsPages page="profile" />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Route>
        </Routes>
      </Suspense>
    </AuthContext.Provider>
  );
}

function RequireAuth() {
  const { user, ready } = useAuth();
  if (!ready) {
    return (
      <div className="auth-loading" role="status">
        <span className="spinner" />
        Restoring your session...
      </div>
    );
  }
  return user ? <Outlet /> : <Navigate to="/login" replace />;
}

export default App;
