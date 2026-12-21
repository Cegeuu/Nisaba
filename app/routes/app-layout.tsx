import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Form, NavLink, Outlet } from "react-router";
import { BookOpen, FileText, Home, LogOut, Menu, Settings, Users, Wallet } from "lucide-react";
import type { Route } from "./+types/app-layout";
import { CsrfInput } from "~/components/ui";
import { requireAuth } from "~/server/session.server";

export async function loader({ request }: Route.LoaderArgs) {
  const auth = await requireAuth(request);
  return { name: auth.user.displayName, idleMinutes: auth.user.idleTimeoutMinutes };
}

const NAV = [
  { to: "/", key: "home", icon: Home, end: true },
  { to: "/stock", key: "stock", icon: BookOpen },
  { to: "/invoices", key: "invoices", icon: FileText },
  { to: "/clients", key: "clients", icon: Users },
  { to: "/money", key: "money", icon: Wallet },
] as const;

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `flex min-h-11 items-center gap-3 rounded-md px-3 text-body ${isActive ? "bg-lapis-soft text-lapis font-medium" : "text-ink hover:bg-surface"}`;

export default function AppLayout({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  return (
    <div className="min-h-dvh lg:flex">
      <IdleLock minutes={loaderData.idleMinutes} />
      {/* Sidebar (laptop) */}
      <aside className="hidden w-60 shrink-0 border-r border-line bg-surface-sunken lg:block">
        <div className="sticky top-0 flex h-dvh flex-col px-4 py-6">
        <NavLink to="/" className="mb-8 px-2" aria-label="Nisaba">
          <img src="/brand/nisaba-lockup.svg" alt="Nisaba" className="h-9 w-auto dark:hidden" />
          <img src="/brand/nisaba-lockup-reversed.svg" alt="Nisaba" className="hidden h-9 w-auto dark:block" />
        </NavLink>
        <nav aria-label={t("nav.label")} className="flex flex-1 flex-col gap-1">
          {NAV.map(({ to, key, icon: Icon, ...rest }) => (
            <NavLink key={to} to={to} className={linkClass} end={"end" in rest}>
              <Icon size={20} strokeWidth={1.5} aria-hidden /> {t(`nav.${key}`)}
            </NavLink>
          ))}
          <div className="mt-auto flex flex-col gap-1">
            <NavLink to="/settings" className={linkClass} end>
              <Settings size={20} strokeWidth={1.5} aria-hidden /> {t("nav.settings")}
            </NavLink>
            <Form method="post" action="/logout">
              <CsrfInput />
              <button type="submit" className="flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-body text-ink-muted hover:bg-surface">
                <LogOut size={20} strokeWidth={1.5} aria-hidden /> {t("nav.logout")}
              </button>
            </Form>
          </div>
        </nav>
        </div>
      </aside>

      {/* Top bar (phone and tablet) */}
      <header className="sticky top-0 z-10 flex h-14 items-center justify-between border-b border-line bg-surface-raised px-4 lg:hidden">
        <NavLink to="/" aria-label="Nisaba">
          <img src="/brand/nisaba-mark.svg" alt="Nisaba" className="h-8 w-8" />
        </NavLink>
        <Form method="post" action="/logout">
          <CsrfInput />
          <button type="submit" className="btn btn-ghost" aria-label={t("nav.logout")}>
            <LogOut size={20} strokeWidth={1.5} aria-hidden />
          </button>
        </Form>
      </header>

      <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 pb-28 pt-6 md:px-8 lg:pb-12 lg:pt-12">
        <Outlet />
      </main>

      {/* Bottom tab bar (phone) */}
      <nav aria-label={t("nav.label")} className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-5 border-t border-line bg-surface-raised pb-[env(safe-area-inset-bottom)] lg:hidden">
        {[NAV[0], NAV[1], NAV[2], NAV[4]].map(({ to, key, icon: Icon, ...rest }) => (
          <NavLink key={to} to={to} end={"end" in rest} className={({ isActive }) => `flex min-h-14 flex-col items-center justify-center gap-0.5 text-caption ${isActive ? "text-lapis" : "text-ink-muted"}`}>
            <Icon size={20} strokeWidth={1.5} aria-hidden />
            {t(`nav.${key}`)}
          </NavLink>
        ))}
        <NavLink to="/settings" className={({ isActive }) => `flex min-h-14 flex-col items-center justify-center gap-0.5 text-caption ${isActive ? "text-lapis" : "text-ink-muted"}`}>
          <Menu size={20} strokeWidth={1.5} aria-hidden />
          {t("nav.more")}
        </NavLink>
      </nav>
    </div>
  );
}

/** Reloads the page once the idle timeout passes, so the locked session sends her to sign-in. */
function IdleLock({ minutes }: { minutes: number }) {
  useEffect(() => {
    let timer: number | undefined;
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => window.location.reload(), minutes * 60_000 + 5_000);
    };
    const events = ["pointerdown", "keydown", "visibilitychange"] as const;
    for (const ev of events) window.addEventListener(ev, reset, { passive: true });
    reset();
    return () => {
      window.clearTimeout(timer);
      for (const ev of events) window.removeEventListener(ev, reset);
    };
  }, [minutes]);
  return null;
}
