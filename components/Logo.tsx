type LogoProps = {
  className?: string;
  stacked?: boolean;
};

/**
 * Official VIP Motors brand mark.
 *
 * Renders the supplied logo file at its native 300x146 proportions — never
 * redrawn, recoloured or cropped — with TITLE TRACKER set beneath a rule.
 */
export function Logo({ className = "", stacked = false }: LogoProps) {
  return (
    <div className={className}>
      <div className="flex flex-col items-center">
        <img
          src="/vip-motors-logo.webp"
          alt="VIP Motors"
          width={300}
          height={146}
          decoding="async"
          className={stacked ? "h-auto w-64 max-w-full" : "h-auto w-40 max-w-full"}
        />
        <span className="mt-2 flex w-full items-center gap-2">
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
