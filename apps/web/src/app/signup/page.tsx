import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AuthForm } from "@/components/AuthForm";
import { BrandLogo } from "@/components/BrandLogo";

export const metadata: Metadata = {
  title: "Sign Up — ViralLens",
  description: "Create a ViralLens account for AI Document Intelligence.",
};

export default function SignupPage() {
  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-zinc-950 text-zinc-100">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 -top-40 h-96 bg-gradient-to-b from-indigo-500/15 via-violet-500/5 to-transparent blur-3xl"
      />

      <header className="relative z-10 border-b border-zinc-800/80 bg-zinc-950/80 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <BrandLogo />
          <Link
            href="/login"
            className="rounded-lg border border-zinc-800 bg-zinc-900/70 px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-700 hover:bg-zinc-900"
          >
            Sign in
          </Link>
        </div>
      </header>

      <main className="relative z-10 flex flex-1 items-center justify-center px-6 py-12">
        <Suspense
          fallback={
            <div className="h-[28rem] w-full max-w-md animate-pulse rounded-2xl border border-zinc-800 bg-zinc-900/50" />
          }
        >
          <AuthForm mode="signup" />
        </Suspense>
      </main>
    </div>
  );
}
