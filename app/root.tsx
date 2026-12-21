import { useMemo } from "react";
import { I18nextProvider, useTranslation } from "react-i18next";
import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useRouteError,
  useRouteLoaderData,
  type LinksFunction,
} from "react-router";
import type { Route } from "./+types/root";
import { createI18n, isLang, type Lang } from "./i18n";
import { useNonce } from "./lib/nonce";
import stylesheet from "./app.css?url";
import { csrfToken, getAuth } from "./server/session.server";

export const links: LinksFunction = () => [
  { rel: "stylesheet", href: stylesheet },
  { rel: "icon", href: "/brand/nisaba-favicon.svg", type: "image/svg+xml" },
  { rel: "apple-touch-icon", href: "/brand/nisaba-app-icon.svg" },
  { rel: "manifest", href: "/manifest.webmanifest" },
];

export async function loader({ request }: Route.LoaderArgs) {
  const auth = await getAuth(request);
  const cookieLang = /(?:^|;\s*)nisaba_lang=(nl|en)/.exec(request.headers.get("Cookie") ?? "")?.[1];
  const lang: Lang = auth ? auth.user.locale : isLang(cookieLang) ? cookieLang : "nl";
  return {
    lang,
    csrf: auth ? csrfToken(auth.session.id) : null,
    user: auth && !auth.session.restricted ? { name: auth.user.displayName } : null,
  };
}

export function useRootData() {
  return useRouteLoaderData<typeof loader>("root");
}

export function Layout({ children }: { children: React.ReactNode }) {
  const nonce = useNonce();
  const data = useRootData();
  const lang = data?.lang ?? "nl";
  const i18n = useMemo(() => createI18n(lang), [lang]);
  return (
    <html lang={lang}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex, nofollow" />
        <meta name="referrer" content="same-origin" />
        <meta name="theme-color" content="#f6f1e7" media="(prefers-color-scheme: light)" />
        <meta name="theme-color" content="#16120e" media="(prefers-color-scheme: dark)" />
        <Meta />
        <Links />
      </head>
      <body className="min-h-dvh bg-surface text-ink">
        <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
        <ScrollRestoration nonce={nonce} />
        <Scripts nonce={nonce} />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary() {
  const error = useRouteError();
  const { t } = useTranslation();
  const status = isRouteErrorResponse(error) ? error.status : 500;
  return (
    <main className="mx-auto max-w-lg px-6 py-24 text-center">
      <img src="/brand/nisaba-mark.svg" alt="" className="mx-auto mb-6 h-14 w-14" />
      <h1 className="text-display-l">{status === 404 ? t("error.notFoundTitle") : t("error.title")}</h1>
      <p className="mt-3 text-ink-muted">{status === 404 ? t("error.notFoundBody") : t("error.body")}</p>
      <a href="/" className="btn btn-primary mt-8">
        {t("error.home")}
      </a>
    </main>
  );
}
