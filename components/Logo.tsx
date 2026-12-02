type LogoProps = {
  className?: string;
  stacked?: boolean;
};

/**
 * Text-based brand mark that mirrors the approved mockup: a chrome swoosh over
 * the VIP MOTORS wordmark, with TITLE TRACKER set beneath a rule.
 */
export function Logo({ className = "", stacked = false }: LogoProps) {
  return (
    <div className={className}>
      <div className="flex flex-col items-center">
        <svg
          viewBox="0 0 120 20"
          aria-hidden="true"
          className={stacked ? "mb-1 h-5 w-28" : "mb-0.5 h-4 w-20"}
        >
          <defs>
            <linearGradient id="vip-swoosh" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#dbeafe" />
              <stop offset="45%" stopColor="#ffffff" />
              <stop offset="100%" stopColor="#60a5fa" />
            </linearGradient>
          </defs>
          <path
            d="M4 15c22-9 52-12 112-8-26-1-52 0-70 3-16 2-30 4-42 5Z"
            fill="url(#vip-swoosh)"
          />
          <path
            d="M6 17.5c28-7.5 62-8.5 106-4.5"
            fill="none"
            stroke="url(#vip-swoosh)"
            strokeWidth="1.2"
            strokeLinecap="round"
            opacity="0.75"
          />
        </svg>
        <span
          className={
            stacked
              ? "text-3xl font-black italic tracking-tight text-white"
              : "text-lg font-black italic tracking-tight text-white"
          }
        >
          VIP MOTORS
        </span>
        <span className="mt-1 flex w-full items-center gap-2">
          <span className="h-px flex-1 bg-white/40" />
          <span className="text-[9px] font-semibold uppercase tracking-[0.32em] text-white/80">
            Title Tracker
          </span>
          <span className="h-px flex-1 bg-white/40" />
        </span>
      </div>
    </div>
  );
}
