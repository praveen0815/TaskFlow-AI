import { useState, type FormEvent } from "react";
import { ArrowRight, Workflow } from "lucide-react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { ApiError } from "../lib/api";
import { useAuth } from "../App";

export default function AuthPage({ register = false }: { register?: boolean }) {
  const { user, ready, signIn, register: signUp } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const notice = typeof location.state === "object" && location.state !== null && "notice" in location.state && typeof location.state.notice === "string"
    ? location.state.notice
    : "";

  if (ready && user) return <Navigate to="/" replace />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (register) await signUp(email, displayName, password);
      else await signIn(email, password);
      navigate("/", { replace: true });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Unable to connect. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-orbit auth-orbit-one" />
      <div className="auth-orbit auth-orbit-two" />
      <section className="auth-card">
        <Link to="/" className="brand auth-brand">
          <span className="brand-mark"><Workflow size={19} /></span>
          <span>taskflow<span className="brand-dot">.</span></span>
        </Link>
        <div className="auth-heading">
          <p className="eyebrow">YOUR WORKFLOW CONTROL PLANE</p>
          <h1>{register ? "Create your workspace" : "Welcome back"}</h1>
          <p>{register ? "Build a calmer way to get work done." : "Sign in to pick up where you left off."}</p>
        </div>
        {notice && <p className="auth-notice" role="status">{notice}</p>}
        <form className="form-stack" onSubmit={submit}>
          {register && (
            <label>
              <span>Full name</span>
              <input autoComplete="name" required maxLength={100} value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
            </label>
          )}
          <label>
            <span>Work email</span>
            <input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
          </label>
          <label>
            <span>Password</span>
            <input
              type="password"
              autoComplete={register ? "new-password" : "current-password"}
              required
              minLength={register ? 12 : 1}
              maxLength={128}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            {register && <small>Use at least 12 characters.</small>}
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="button button-primary button-wide" disabled={busy}>
            {busy ? "Please wait..." : register ? "Create account" : "Sign in"}
            {!busy && <ArrowRight size={16} />}
          </button>
        </form>
        <p className="auth-switch">
          {register ? "Already have an account?" : "New to TaskFlow?"}{" "}
          <Link to={register ? "/login" : "/register"}>{register ? "Sign in" : "Create an account"}</Link>
        </p>
        <p className="auth-security">Secure session | Your data stays yours</p>
      </section>
    </main>
  );
}
