import Link from "next/link";

interface BrandLogoProps {
  showSubtitle?: boolean;
}

export function BrandLogo({ showSubtitle = true }: BrandLogoProps) {
  return (
    <Link href="/" className="flex items-center gap-3 group">
      <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-indigo-500/40 bg-indigo-500/10 text-indigo-400 transition-colors group-hover:border-indigo-400/60 group-hover:bg-indigo-500/15">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          className="h-5 w-5"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="7" />
          <path strokeLinecap="round" d="m20 20-3.5-3.5" />
          <path strokeLinecap="round" d="M11 8v6M8 11h6" />
        </svg>
      </div>
      <div>
        <span className="text-lg font-semibold tracking-tight text-white">
          ViralLens
        </span>
        {showSubtitle ? (
          <span className="ml-2 hidden text-xs text-zinc-400 sm:inline">
            AI Document Intelligence
          </span>
        ) : null}
      </div>
    </Link>
  );
}
