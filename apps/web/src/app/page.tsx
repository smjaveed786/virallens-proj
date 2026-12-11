import Link from "next/link";
import {
  ArrowRight,
  Bot,
  Database,
  FileSearch,
  FileText,
  FileUp,
  History,
  Lock,
  MessageSquareQuote,
  ShieldCheck,
  Sparkles,
  User,
} from "lucide-react";
import { BrandLogo } from "@/components/BrandLogo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";

const features = [
  {
    icon: FileUp,
    title: "Private PDF Library",
    description:
      "Upload PDF files up to 10 MB per document, track processing status, download via expiring signed links, or delete documents cleanly.",
  },
  {
    icon: FileText,
    title: "Page-Aware Extraction",
    description:
      "Parses PDFs page by page and creates overlapping text chunks while preserving 1-based page numbers for accurate referencing.",
  },
  {
    icon: Database,
    title: "Semantic Vector Search",
    description:
      "Indexes document chunks with 1536-dimensional Gemini embeddings stored in PostgreSQL pgvector for cosine-similarity retrieval.",
  },
  {
    icon: Sparkles,
    title: "Grounded AI Chat",
    description:
      "Generates answers strictly from retrieved passages and explicitly reports insufficient context when your uploaded documents lack the answer.",
  },
  {
    icon: FileSearch,
    title: "Verifiable Citations",
    description:
      "Every inline [Source N] marker is validated against retrieved chunks—inspect the exact source excerpt, page number, and file on click.",
  },
  {
    icon: History,
    title: "Conversation History",
    description:
      "Continue multi-turn Q&A scoped to a single PDF or across all indexed documents, with immutable conversation scope and deletion.",
  },
] as const;

const workflowSteps = [
  {
    step: "01",
    title: "Upload your PDF",
    description:
      "Add a PDF document (up to 10 MB) to your account's private storage library.",
  },
  {
    step: "02",
    title: "Extract and index its content",
    description:
      "Trigger page-level text extraction, overlapping chunk creation, and Gemini vector embedding in one flow.",
  },
  {
    step: "03",
    title: "Ask questions and verify cited sources",
    description:
      "Query a single document or your entire library, inspect cited chunk excerpts by page, and download the source PDF.",
  },
] as const;

const securityControls = [
  {
    icon: ShieldCheck,
    title: "Row-Level Ownership Isolation",
    description:
      "Authenticated access through Supabase Auth and PostgreSQL Row-Level Security scopes documents, versions, chunks, conversations, and messages strictly to your account.",
  },
  {
    icon: Lock,
    title: "Private Storage & Signed URLs",
    description:
      "PDFs are stored inside a private bucket under user-owned paths. Downloads are served only through authenticated requests and short-lived signed URLs.",
  },
  {
    icon: MessageSquareQuote,
    title: "Untrusted-Document Prompt Boundaries",
    description:
      "Retrieved PDF text and conversation turns are wrapped as untrusted data inside grounded prompts to resist embedded prompt-injection instructions.",
  },
] as const;

export default function Home() {
  return (
    <div className="relative flex min-h-screen flex-col overflow-x-hidden bg-zinc-950 text-zinc-100">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 -top-40 h-96 bg-gradient-to-b from-indigo-500/15 via-violet-500/5 to-transparent blur-3xl"
      />

      {/* Navigation */}
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-zinc-950/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <BrandLogo />

          <nav
            aria-label="Homepage sections"
            className="hidden items-center gap-6 text-sm text-zinc-400 md:flex"
          >
            <a
              href="#features"
              className="transition-colors hover:text-zinc-100"
            >
              Features
            </a>
            <a
              href="#how-it-works"
              className="transition-colors hover:text-zinc-100"
            >
              How It Works
            </a>
            <a
              href="#security"
              className="transition-colors hover:text-zinc-100"
            >
              Security
            </a>
          </nav>

          <div className="flex items-center gap-2 sm:gap-3">
            <Button
              asChild
              variant="outline"
              size="sm"
              className="border-zinc-800 bg-zinc-900/70 text-zinc-200 hover:border-zinc-700 hover:bg-zinc-900"
            >
              <Link href="/login">Sign In</Link>
            </Button>
            <Button
              asChild
              size="sm"
              className="bg-indigo-500 text-white hover:bg-indigo-400"
            >
              <Link href="/signup">Get Started</Link>
            </Button>
          </div>
        </div>
      </header>

      <main className="relative z-10 flex-1">
        {/* Hero */}
        <section className="mx-auto max-w-6xl px-4 pt-12 pb-16 sm:px-6 sm:pt-20 sm:pb-24">
          <div className="grid items-center gap-10 lg:grid-cols-12 lg:gap-12">
            <div className="min-w-0 space-y-6 lg:col-span-6">
              <Badge
                variant="outline"
                className="border-indigo-500/30 bg-indigo-500/10 font-mono text-[11px] uppercase tracking-wider text-indigo-300"
              >
                AI Document Intelligence
              </Badge>

              <h1 className="text-4xl font-semibold tracking-tight text-white sm:text-5xl">
                Chat With Your Documents. Verify Every Answer.
              </h1>

              <p className="text-base leading-relaxed text-zinc-400 sm:text-lg">
                Upload PDFs, ask questions in natural language, and receive
                grounded AI answers backed by clickable source citations and
                exact page references.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Button
                  asChild
                  size="lg"
                  className="bg-indigo-500 px-5 text-white hover:bg-indigo-400"
                >
                  <Link href="/signup">
                    Create Free Account
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </Link>
                </Button>
                <Button
                  asChild
                  variant="outline"
                  size="lg"
                  className="border-zinc-800 bg-zinc-900/70 px-5 text-zinc-200 hover:border-zinc-700 hover:bg-zinc-900"
                >
                  <Link href="/login">Explore the Workspace</Link>
                </Button>
              </div>
            </div>

            {/* Illustrative Static Product Preview */}
            <div
              aria-label="Illustrative product preview"
              className="min-w-0 lg:col-span-6"
            >
              <Card className="border-zinc-800/90 bg-zinc-900/60 shadow-2xl shadow-black/50 ring-zinc-800">
                <CardHeader className="border-b border-zinc-800/80 pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <div className="flex size-7 shrink-0 items-center justify-center rounded-md border border-indigo-500/30 bg-indigo-500/10 text-indigo-300">
                        <FileText className="size-3.5" aria-hidden="true" />
                      </div>
                      <span className="truncate font-mono text-xs text-zinc-200">
                        architecture-spec.pdf
                      </span>
                    </div>
                    <Badge
                      variant="outline"
                      className="border-zinc-700 bg-zinc-950 font-mono text-[10px] text-zinc-400"
                    >
                      Sample Preview
                    </Badge>
                  </div>
                </CardHeader>

                <CardContent className="space-y-4 pt-4">
                  {/* Sample User Question */}
                  <div className="flex justify-end gap-2.5">
                    <div className="max-w-[85%] rounded-2xl rounded-tr-sm border border-indigo-500/30 bg-indigo-500/15 px-3.5 py-2.5 text-xs leading-relaxed text-zinc-100 sm:text-sm">
                      What thermal limit is specified for the primary shield?
                    </div>
                    <div className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/15 text-indigo-300">
                      <User className="size-3.5" aria-hidden="true" />
                    </div>
                  </div>

                  {/* Sample Grounded Assistant Reply */}
                  <div className="flex items-start gap-2.5">
                    <div className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-indigo-400">
                      <Bot className="size-3.5" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-3 rounded-2xl rounded-tl-sm border border-zinc-800 bg-zinc-950/80 p-3.5">
                      <p className="text-xs leading-relaxed text-zinc-200 sm:text-sm">
                        The primary thermal shield is rated up to 1420 Kelvin
                        and uses titanium-zirconium alloy plates{" "}
                        <span className="inline-flex items-center rounded border border-indigo-500/40 bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[11px] font-medium text-indigo-200">
                          [Source 1]
                        </span>
                        .
                      </p>

                      <div className="border-t border-zinc-800/80 pt-2.5">
                        <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900/70 px-2.5 py-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <Badge className="shrink-0 bg-indigo-500/20 font-mono text-[10px] text-indigo-200">
                              Source 1
                            </Badge>
                            <span className="truncate font-mono text-[11px] text-zinc-300">
                              architecture-spec.pdf
                            </span>
                          </div>
                          <span className="shrink-0 font-mono text-[11px] text-emerald-300">
                            Page 2
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </section>

        <Separator className="mx-auto max-w-6xl bg-zinc-800/70" />

        {/* Features */}
        <section
          id="features"
          className="mx-auto max-w-6xl scroll-mt-20 px-4 py-16 sm:px-6 sm:py-20"
        >
          <div className="max-w-2xl space-y-2">
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-indigo-400">
              Capabilities
            </p>
            <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              Built for grounded answers, not guesswork
            </h2>
            <p className="text-sm leading-relaxed text-zinc-400 sm:text-base">
              Every stage from PDF ingestion to citation verification is
              designed to keep responses traceable back to your uploaded files.
            </p>
          </div>

          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {features.map((feature) => {
              const Icon = feature.icon;
              return (
                <Card
                  key={feature.title}
                  className="border-zinc-800/90 bg-zinc-900/50 ring-zinc-800 transition-colors hover:border-zinc-700 hover:bg-zinc-900/70"
                >
                  <CardHeader>
                    <div className="mb-2 flex size-9 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-indigo-300">
                      <Icon className="size-4" aria-hidden="true" />
                    </div>
                    <CardTitle className="text-base text-white">
                      {feature.title}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <CardDescription className="text-sm leading-relaxed text-zinc-400">
                      {feature.description}
                    </CardDescription>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </section>

        <Separator className="mx-auto max-w-6xl bg-zinc-800/70" />

        {/* How It Works */}
        <section
          id="how-it-works"
          className="mx-auto max-w-6xl scroll-mt-20 px-4 py-16 sm:px-6 sm:py-20"
        >
          <div className="max-w-2xl space-y-2">
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-indigo-400">
              How It Works
            </p>
            <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              From raw PDF to verifiable answers in three steps
            </h2>
          </div>

          <div className="mt-10 grid gap-4 md:grid-cols-3">
            {workflowSteps.map((item) => (
              <Card
                key={item.step}
                className="border-zinc-800/90 bg-zinc-900/40 ring-zinc-800"
              >
                <CardHeader>
                  <span className="font-mono text-xs font-semibold text-indigo-400">
                    STEP {item.step}
                  </span>
                  <CardTitle className="pt-1 text-base text-white">
                    {item.title}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm leading-relaxed text-zinc-400">
                    {item.description}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>

        <Separator className="mx-auto max-w-6xl bg-zinc-800/70" />

        {/* Security and Privacy */}
        <section
          id="security"
          className="mx-auto max-w-6xl scroll-mt-20 px-4 py-16 sm:px-6 sm:py-20"
        >
          <div className="max-w-2xl space-y-2">
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-indigo-400">
              Security &amp; Privacy
            </p>
            <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              Your documents stay isolated to your account
            </h2>
            <p className="text-sm leading-relaxed text-zinc-400 sm:text-base">
              Authentication, database access, file downloads, and AI prompting
              enforce strict ownership boundaries at every layer.
            </p>
          </div>

          <div className="mt-10 grid gap-4 md:grid-cols-3">
            {securityControls.map((control) => {
              const Icon = control.icon;
              return (
                <Card
                  key={control.title}
                  className="border-zinc-800/90 bg-zinc-900/50 ring-zinc-800"
                >
                  <CardHeader>
                    <div className="mb-2 flex size-9 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
                      <Icon className="size-4" aria-hidden="true" />
                    </div>
                    <CardTitle className="text-base text-white">
                      {control.title}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm leading-relaxed text-zinc-400">
                      {control.description}
                    </p>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </section>

        {/* Final CTA */}
        <section className="mx-auto max-w-6xl px-4 pb-16 sm:px-6 sm:pb-24">
          <div className="rounded-2xl border border-indigo-500/30 bg-gradient-to-br from-indigo-500/10 via-zinc-900/80 to-zinc-900/90 p-6 sm:p-10">
            <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
              <div className="max-w-2xl space-y-2">
                <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                  Ready to chat with your PDFs?
                </h2>
                <p className="text-sm leading-relaxed text-zinc-300 sm:text-base">
                  Create an account to upload documents, index pages with vector
                  search, and verify every AI response with page citations.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <Button
                  asChild
                  size="lg"
                  className="bg-indigo-500 px-5 text-white hover:bg-indigo-400"
                >
                  <Link href="/signup">
                    Create Free Account
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </Link>
                </Button>
                <Button
                  asChild
                  variant="outline"
                  size="lg"
                  className="border-zinc-700 bg-zinc-950/70 px-5 text-zinc-100 hover:bg-zinc-900"
                >
                  <Link href="/login">Sign In</Link>
                </Button>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="relative z-10 border-t border-zinc-800/80 bg-zinc-950/90">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="space-y-1">
            <BrandLogo showSubtitle={false} />
            <p className="text-xs text-zinc-500">
              AI-powered document intelligence with verifiable source citations.
            </p>
          </div>

          <nav
            aria-label="Footer navigation"
            className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-zinc-400"
          >
            <a href="#features" className="hover:text-zinc-100">
              Features
            </a>
            <a href="#how-it-works" className="hover:text-zinc-100">
              How It Works
            </a>
            <a href="#security" className="hover:text-zinc-100">
              Security
            </a>
            <Link href="/login" className="hover:text-zinc-100">
              Sign In
            </Link>
            <Link href="/signup" className="hover:text-zinc-100">
              Sign Up
            </Link>
            <Link href="/dashboard" className="hover:text-zinc-100">
              Workspace
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
