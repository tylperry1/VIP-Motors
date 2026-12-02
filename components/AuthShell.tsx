import { Logo } from "./Logo";

export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-white lg:grid lg:grid-cols-[1.05fr_1fr]">
      <section className="relative hidden overflow-hidden bg-navy-900 lg:block">
        <div
          className="absolute inset-0 bg-cover bg-center"
          style={{ backgroundImage: "url('/login-hero.jpg')" }}
          aria-hidden="true"
        />
        <div
          className="absolute inset-0 bg-gradient-to-br from-navy-900 via-navy-900/70 to-navy-900/20"
          aria-hidden="true"
        />
        <div className="relative flex h-full flex-col justify-between p-10 xl:p-14">
          <Logo className="max-w-[280px]" stacked />
          <div className="max-w-sm text-sm text-slate-300">
            <p className="text-base font-semibold text-white">Secure title management.</p>
            <p className="mt-2 leading-relaxed">
              Track every vehicle title, status and document in one private workspace.
            </p>
          </div>
        </div>
      </section>

      <section className="flex min-h-screen items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-[420px]">
          <div className="mb-8 lg:hidden">
            <div className="rounded-xl bg-navy-800 px-4 py-4">
              <Logo stacked />
            </div>
          </div>
          {children}
        </div>
      </section>
    </div>
  );
}
