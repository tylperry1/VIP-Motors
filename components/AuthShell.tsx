import { Logo } from "./Logo";

export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-paper lg:grid lg:grid-cols-[1.05fr_1fr]">
      <section className="relative hidden overflow-hidden bg-navy-900 lg:flex lg:flex-col lg:justify-between">
        <div
          className="absolute inset-0 bg-cover bg-center"
          style={{ backgroundImage: "url('/login-hero.jpg')" }}
          aria-hidden="true"
        />
        <div
          className="absolute inset-0 bg-gradient-to-tr from-navy-900 via-navy-900/80 to-navy-900/25"
          aria-hidden="true"
        />
        <div
          className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black via-black/70 to-transparent"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -right-24 top-1/3 h-[420px] w-[420px] rounded-full bg-[radial-gradient(circle,rgba(201,166,90,0.22),transparent_70%)]"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute inset-y-0 right-0 w-px bg-gradient-to-b from-transparent via-brand-400/45 to-transparent"
          aria-hidden="true"
        />

        <div className="relative p-10 xl:p-14">
          <Logo className="max-w-[280px]" stacked />
        </div>

        <div className="relative p-10 xl:p-14">
          <span className="inline-flex items-center gap-2 rounded-full border border-brand-400/35 bg-black/40 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.22em] text-brand-200">
            Internal system
          </span>
          <h2 className="mt-5 max-w-sm text-2xl font-semibold leading-snug tracking-tight text-white xl:text-[28px]">
            Secure title management, end to end.
          </h2>
          <p className="mt-3 max-w-sm text-sm leading-relaxed text-[#c9c3b6]">
            Track every vehicle title, status and document in one private workspace.
          </p>
          <div className="mt-8 flex items-center gap-3 text-[10px] font-semibold uppercase tracking-[0.28em] text-brand-300/80">
            <span className="h-px w-10 bg-brand-400/50" />
            Authorised personnel only
          </div>
        </div>
      </section>

      <section className="relative flex min-h-screen flex-col items-center justify-center px-3 py-6 sm:px-8 sm:py-10">
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-64 bg-[radial-gradient(600px_240px_at_50%_-40%,rgba(201,166,90,0.16),transparent_70%)]"
          aria-hidden="true"
        />
        <div className="relative w-full max-w-[420px]">
          <div className="mb-5 rounded-2xl border border-brand-400/25 bg-navy-900 px-4 py-4 sm:mb-7 sm:px-5 sm:py-5 lg:hidden">
            <Logo stacked />
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_18px_50px_-24px_rgba(24,20,12,0.35)] min-[380px]:p-6 sm:p-8">
            {children}
          </div>
          <p className="mt-6 text-center text-[11px] font-medium uppercase tracking-[0.2em] text-slate-500">
            VIP Motors · Title Tracker
          </p>
        </div>
      </section>
    </div>
  );
}
