import type { ReactNode } from "react";

/** Centered layout for sign-in, setup and recovery, with the stacked logo. */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-6 py-12">
      <img src="/brand/nisaba-stacked.svg" alt="Nisaba" className="mb-8 h-28 w-auto dark:hidden" />
      <img src="/brand/nisaba-lockup-reversed.svg" alt="Nisaba" className="mb-8 hidden h-12 w-auto dark:block" />
      <div className="card w-full max-w-md p-6 md:p-8">{children}</div>
      <img src="/brand/nisaba-star-gold.svg" alt="" className="mt-10 h-5 w-5 opacity-70" />
    </main>
  );
}
