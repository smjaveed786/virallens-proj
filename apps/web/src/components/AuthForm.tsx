"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { getOptionalSupabasePublicEnv } from "@/lib/supabase/env";
import { sanitizeNextPath } from "@/lib/workspaceNav";

interface AuthFormProps {
  mode: "login" | "signup";
}

interface FieldErrors {
  fullName?: string;
  email?: string;
  password?: string;
  confirmPassword?: string;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function mapAuthErrorMessage(rawMessage: string): string {
  const lower = rawMessage.toLowerCase();
  if (lower.includes("invalid login credentials")) {
    return "Invalid email or password. Please check your credentials and try again.";
  }
  if (lower.includes("email not confirmed")) {
    return "Email confirmation is required by the Supabase project for this account. Disable 'Confirm email' in Supabase Dashboard -> Authentication -> Providers -> Email to allow immediate login.";
  }
  if (lower.includes("user already registered")) {
    return "An account with this email already exists. Try signing in instead.";
  }
  if (lower.includes("password should be at least")) {
    return "Password does not meet the minimum security length requirement.";
  }
  return rawMessage;
}

export function AuthForm({ mode }: AuthFormProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isSignup = mode === "signup";

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(() => {
    const queryError = searchParams.get("error");
    if (queryError === "auth_callback_failed") {
      return "Authentication callback failed or expired. Please sign in again.";
    }
    if (queryError === "supabase_not_configured") {
      return "Supabase environment variables are not configured yet.";
    }
    return null;
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isConfigured = getOptionalSupabasePublicEnv() !== null;

  function validate(): boolean {
    const errors: FieldErrors = {};
    const trimmedEmail = email.trim();
    const trimmedName = fullName.trim();

    if (isSignup && trimmedName.length < 2) {
      errors.fullName = "Please enter your full name (at least 2 characters).";
    }

    if (!EMAIL_REGEX.test(trimmedEmail)) {
      errors.email = "Please enter a valid email address.";
    }

    if (isSignup) {
      if (password.length < 8) {
        errors.password = "Password must be at least 8 characters long.";
      }
      if (confirmPassword !== password) {
        errors.confirmPassword = "Passwords do not match.";
      }
    } else if (password.length === 0) {
      errors.password = "Please enter your password.";
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    if (!validate()) {
      return;
    }

    if (!isConfigured) {
      setFormError(
        "Supabase is not configured. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to apps/web/.env.local.",
      );
      return;
    }

    setIsSubmitting(true);

    try {
      const supabase = createSupabaseBrowserClient();
      const trimmedEmail = email.trim().toLowerCase();

      if (isSignup) {
        const { data, error } = await supabase.auth.signUp({
          email: trimmedEmail,
          password,
          options: {
            data: {
              full_name: fullName.trim(),
            },
          },
        });

        if (error) {
          setFormError(mapAuthErrorMessage(error.message));
          return;
        }

        if (data.session) {
          router.push("/dashboard");
          router.refresh();
          return;
        }

        const { data: signInData, error: signInError } =
          await supabase.auth.signInWithPassword({
            email: trimmedEmail,
            password,
          });

        if (!signInError && signInData.session) {
          router.push("/dashboard");
          router.refresh();
          return;
        }

        const signInLower = signInError?.message.toLowerCase() ?? "";
        const confirmationEnabled =
          signInLower.includes("email not confirmed") ||
          !data.user?.email_confirmed_at;

        setFormError(
          confirmationEnabled
            ? "Account created, but Supabase Email Confirmation is currently enabled on this project. Disable 'Confirm email' under Supabase Dashboard -> Authentication -> Providers -> Email to allow immediate access after signup."
            : mapAuthErrorMessage(
                signInError?.message ??
                  "Account created, but Supabase did not return an active session. Please try signing in.",
              ),
        );
        return;
      }

      const { error } = await supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      });

      if (error) {
        setFormError(mapAuthErrorMessage(error.message));
        return;
      }

      const targetPath = sanitizeNextPath(searchParams.get("next"));
      router.push(targetPath);
      router.refresh();
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : "An unexpected error occurred during authentication.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900/70 p-6 shadow-2xl shadow-black/50 backdrop-blur sm:p-8">
      <div className="space-y-2">
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-indigo-400">
          {isSignup ? "Create Workspace Account" : "Welcome Back"}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-white">
          {isSignup ? "Sign up for ViralLens" : "Sign in to ViralLens"}
        </h1>
        <p className="text-sm text-zinc-400">
          {isSignup
            ? "Create your account to access your protected workspace."
            : "Enter your credentials to access your authenticated dashboard."}
        </p>
      </div>

      {!isConfigured ? (
        <div
          role="alert"
          className="mt-5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-200"
        >
          Supabase public keys are missing. Configure{" "}
          <code className="font-mono">NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
          <code className="font-mono">NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code>{" "}
          in <code className="font-mono">apps/web/.env.local</code> to enable authentication.
        </div>
      ) : null}

      {formError ? (
        <div
          role="alert"
          className="mt-5 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200"
        >
          {formError}
        </div>
      ) : null}

      <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
        {isSignup ? (
          <div>
            <label
              htmlFor="fullName"
              className="block text-xs font-medium uppercase tracking-wider text-zinc-300"
            >
              Full name
            </label>
            <input
              id="fullName"
              name="fullName"
              type="text"
              autoComplete="name"
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              placeholder="Alex Rivera"
              aria-invalid={Boolean(fieldErrors.fullName)}
              className="mt-1.5 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 outline-none transition-colors focus:border-indigo-500"
            />
            {fieldErrors.fullName ? (
              <p className="mt-1.5 text-xs text-red-400">
                {fieldErrors.fullName}
              </p>
            ) : null}
          </div>
        ) : null}

        <div>
          <label
            htmlFor="email"
            className="block text-xs font-medium uppercase tracking-wider text-zinc-300"
          >
            Email address
          </label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@company.com"
            aria-invalid={Boolean(fieldErrors.email)}
            className="mt-1.5 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 outline-none transition-colors focus:border-indigo-500"
          />
          {fieldErrors.email ? (
            <p className="mt-1.5 text-xs text-red-400">{fieldErrors.email}</p>
          ) : null}
        </div>

        <div>
          <label
            htmlFor="password"
            className="block text-xs font-medium uppercase tracking-wider text-zinc-300"
          >
            Password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete={isSignup ? "new-password" : "current-password"}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={isSignup ? "At least 8 characters" : "Enter password"}
            aria-invalid={Boolean(fieldErrors.password)}
            className="mt-1.5 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 outline-none transition-colors focus:border-indigo-500"
          />
          {fieldErrors.password ? (
            <p className="mt-1.5 text-xs text-red-400">
              {fieldErrors.password}
            </p>
          ) : null}
        </div>

        {isSignup ? (
          <div>
            <label
              htmlFor="confirmPassword"
              className="block text-xs font-medium uppercase tracking-wider text-zinc-300"
            >
              Confirm password
            </label>
            <input
              id="confirmPassword"
              name="confirmPassword"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              placeholder="Re-enter password"
              aria-invalid={Boolean(fieldErrors.confirmPassword)}
              className="mt-1.5 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 outline-none transition-colors focus:border-indigo-500"
            />
            {fieldErrors.confirmPassword ? (
              <p className="mt-1.5 text-xs text-red-400">
                {fieldErrors.confirmPassword}
              </p>
            ) : null}
          </div>
        ) : null}

        <button
          type="submit"
          disabled={isSubmitting}
          className="mt-2 flex w-full items-center justify-center rounded-lg bg-indigo-500 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting
            ? isSignup
              ? "Creating account..."
              : "Signing in..."
            : isSignup
              ? "Create account"
              : "Sign in"}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-zinc-400">
        {isSignup ? (
          <>
            Already have an account?{" "}
            <Link
              href="/login"
              className="font-medium text-indigo-400 hover:text-indigo-300"
            >
              Sign in
            </Link>
          </>
        ) : (
          <>
            Need an account?{" "}
            <Link
              href="/signup"
              className="font-medium text-indigo-400 hover:text-indigo-300"
            >
              Sign up
            </Link>
          </>
        )}
      </p>
    </div>
  );
}
