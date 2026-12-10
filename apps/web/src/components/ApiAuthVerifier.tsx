"use client";

import { useState, type FormEvent } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { getApiBaseUrl } from "@/lib/supabase/env";

interface VerificationState {
  status: "idle" | "loading" | "success" | "error";
  payload?: string;
}

export function ApiAuthVerifier() {
  const [state, setState] = useState<VerificationState>({ status: "idle" });
  const [fullNameInput, setFullNameInput] = useState("");
  const [profileStatus, setProfileStatus] = useState<VerificationState>({
    status: "idle",
  });

  async function getAccessToken(): Promise<string | null> {
    const supabase = createSupabaseBrowserClient();
    // Refresh/validate session before reading access_token
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return null;
    }

    const {
      data: { session },
    } = await supabase.auth.getSession();

    return session?.access_token ?? null;
  }

  async function handleVerify() {
    setState({ status: "loading" });

    try {
      const accessToken = await getAccessToken();
      if (!accessToken) {
        setState({
          status: "error",
          payload: "No active Supabase access token found in the browser session.",
        });
        return;
      }

      const apiUrl = getApiBaseUrl();
      const [meRes, profileRes] = await Promise.all([
        fetch(`${apiUrl}/api/auth/me`, {
          method: "GET",
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
        fetch(`${apiUrl}/api/profile`, {
          method: "GET",
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      ]);

      const [meBody, profileBody] = await Promise.all([
        meRes.json(),
        profileRes.json(),
      ]);

      const ok = meRes.ok && profileRes.ok;
      setState({
        status: ok ? "success" : "error",
        payload: JSON.stringify(
          { authMe: meBody, profile: profileBody },
          null,
          2,
        ),
      });
    } catch (err) {
      setState({
        status: "error",
        payload:
          err instanceof Error
            ? err.message
            : "Failed to reach backend /api/auth/me or /api/profile.",
      });
    }
  }

  async function handleProfileUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = fullNameInput.trim();
    if (!trimmed) {
      setProfileStatus({
        status: "error",
        payload: "Please enter a full name before saving.",
      });
      return;
    }

    setProfileStatus({ status: "loading" });
    try {
      const accessToken = await getAccessToken();
      if (!accessToken) {
        setProfileStatus({
          status: "error",
          payload: "No active session found. Please sign in again.",
        });
        return;
      }

      const response = await fetch(`${getApiBaseUrl()}/api/profile`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ fullName: trimmed }),
      });

      const body = await response.json();
      setProfileStatus({
        status: response.ok ? "success" : "error",
        payload: JSON.stringify(body, null, 2),
      });
    } catch (err) {
      setProfileStatus({
        status: "error",
        payload:
          err instanceof Error
            ? err.message
            : "Failed to update profile via backend.",
      });
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-medium text-white">
              Backend JWT &amp; Profile Verification
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              Calls <code className="font-mono text-indigo-300">GET /api/auth/me</code>{" "}
              and <code className="font-mono text-indigo-300">GET /api/profile</code>{" "}
              with your Supabase Bearer token.
            </p>
          </div>

          <button
            type="button"
            onClick={handleVerify}
            disabled={state.status === "loading"}
            className="shrink-0 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3.5 py-2 text-xs font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {state.status === "loading" ? "Verifying..." : "Verify Backend JWT"}
          </button>
        </div>

        {state.payload ? (
          <pre
            className={
              state.status === "success"
                ? "mt-4 overflow-x-auto rounded-lg border border-emerald-500/30 bg-zinc-950 p-3 font-mono text-xs text-emerald-300"
                : "mt-4 overflow-x-auto rounded-lg border border-red-500/30 bg-zinc-950 p-3 font-mono text-xs text-red-300"
            }
          >
            {state.payload}
          </pre>
        ) : null}
      </div>

      <form
        onSubmit={handleProfileUpdate}
        className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5"
      >
        <h2 className="text-sm font-medium text-white">
          Update Profile (<code className="font-mono text-indigo-300">PATCH /api/profile</code>)
        </h2>
        <p className="mt-1 text-xs text-zinc-400">
          Updates your <code className="font-mono">profiles</code> row through the
          Express backend using RLS under your verified JWT.
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={fullNameInput}
            onChange={(event) => setFullNameInput(event.target.value)}
            placeholder="Enter updated display name"
            className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-sm text-white placeholder-zinc-500 outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={profileStatus.status === "loading"}
            className="rounded-lg bg-indigo-500 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {profileStatus.status === "loading" ? "Saving..." : "Save Name"}
          </button>
        </div>
        {profileStatus.payload ? (
          <pre
            className={
              profileStatus.status === "success"
                ? "mt-4 overflow-x-auto rounded-lg border border-emerald-500/30 bg-zinc-950 p-3 font-mono text-xs text-emerald-300"
                : "mt-4 overflow-x-auto rounded-lg border border-red-500/30 bg-zinc-950 p-3 font-mono text-xs text-red-300"
            }
          >
            {profileStatus.payload}
          </pre>
        ) : null}
      </form>
    </div>
  );
}
