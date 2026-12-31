"use client";

import { useState } from "react";
import { Lock, ArrowRight } from "lucide-react";
import type { PlayerItem, SessionUser } from "@/components/types";

interface LoginViewProps {
  players: PlayerItem[];
  onLoggedIn: (session: SessionUser) => void;
}

export function LoginView({ players, onLoggedIn }: LoginViewProps) {
  const [selectedId, setSelectedId] = useState<string>(players[0] ? String(players[0].id) : "");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!selectedId) {
      setError("Please select your name.");
      return;
    }
    if (!/^\d{6}$/.test(pin)) {
      setError("Enter your 6-digit PIN.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playerId: Number(selectedId), pin }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Sign in failed.");
        setPin("");
        return;
      }
      onLoggedIn(data.session);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="login-shell">
      <div className="login-card">
        <div className="login-brand">
          <div className="brand-mark" aria-hidden="true">
            LB
          </div>
          <div>
            <h1 style={{ fontSize: 22, lineHeight: 1.15 }}>Ladsbet 26/27</h1>
            <p style={{ margin: "2px 0 0", fontSize: 13, color: "var(--ink-muted)" }}>
              Premier League Prediction League
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="stack" style={{ gap: 16 }}>
          <div>
            <label htmlFor="login-player" className="field-label">
              Player
            </label>
            <select
              id="login-player"
              className="select"
              value={selectedId}
              onChange={(e) => {
                setSelectedId(e.target.value);
                setError(null);
              }}
              disabled={submitting}
            >
              {players.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="login-pin" className="field-label">
              6-Digit PIN
            </label>
            <input
              id="login-pin"
              type="password"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="••••••"
              className="input pin-input"
              value={pin}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
                setPin(digits);
                setError(null);
              }}
              disabled={submitting}
            />
          </div>

          {error && (
            <div className="status-banner error" style={{ marginBottom: 0, padding: "10px 12px" }}>
              <span>{error}</span>
            </div>
          )}

          <button
            id="login-submit-btn"
            type="submit"
            className="btn btn-primary"
            style={{ width: "100%", padding: "12px 16px", fontSize: 15 }}
            disabled={submitting || pin.length !== 6}
          >
            {submitting ? "Checking PIN..." : "Sign In"}
            <ArrowRight size={16} />
          </button>
        </form>

        <div
          style={{
            marginTop: 20,
            paddingTop: 16,
            borderTop: "1px solid var(--border-hairline)",
            display: "flex",
            alignItems: "center",
            gap: 8,
            fontSize: 12.5,
            color: "var(--ink-muted)",
          }}
        >
          <Lock size={14} style={{ flexShrink: 0 }} />
          <span>
            Predictions stay hidden from everyone else until the gameweek&apos;s first kickoff.
            Forgotten your PIN? Ask the league admin to reset it.
          </span>
        </div>
      </div>
    </main>
  );
}
