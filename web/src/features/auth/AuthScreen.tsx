import { useState, type FormEvent } from "react";
import { api, type AuthUser } from "../../api/client";

export function AuthScreen({
  needsBootstrap,
  onSignedIn,
}: {
  needsBootstrap: boolean;
  onSignedIn: (user: AuthUser) => void;
}) {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    try {
      const path = needsBootstrap ? "/api/v1/auth/bootstrap" : "/api/v1/auth/login";
      const body = needsBootstrap ? { fullName, email, password } : { email, password };
      const result = await api.post<{ user: AuthUser }>(path, body);
      onSignedIn(result.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sign in");
    }
  }

  return (
    <div className="auth-screen">
      <form className="card stack" onSubmit={submit}>
        <h1>{needsBootstrap ? "First-Admin Setup" : "Sign In"}</h1>
        {needsBootstrap ? (
          <label>
            Full name
            <input value={fullName} onChange={(event) => setFullName(event.target.value)} required />
          </label>
        ) : null}
        <label>
          Email
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            minLength={needsBootstrap ? 12 : 1}
            required
          />
        </label>
        {error ? <p role="alert">{error}</p> : null}
        <button className="primary" type="submit">
          {needsBootstrap ? "Create administrator" : "Sign in"}
        </button>
      </form>
    </div>
  );
}
