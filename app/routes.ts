import { type RouteConfig, index, layout, route } from "@react-router/dev/routes";

export default [
  // Signed out
  route("login", "routes/login.tsx"),
  route("logout", "routes/logout.tsx"),
  route("setup/:token", "routes/setup.tsx"),
  route("recover", "routes/recover.tsx"),
  route("recover/passkey", "routes/recover-passkey.tsx"),
  route("auth/options", "routes/auth.options.ts"),
  route("auth/verify", "routes/auth.verify.ts"),

  // Signed in
  layout("routes/app-layout.tsx", [
    index("routes/home.tsx"),
    route("invoices", "routes/invoices.tsx"),
    route("invoices/new", "routes/invoices.new.tsx"),
    route("invoices/:id", "routes/invoices.detail.tsx"),
    route("clients", "routes/clients.tsx"),
    route("clients/new", "routes/clients.new.tsx"),
    route("clients/:id", "routes/clients.detail.tsx"),
    route("settings", "routes/settings.tsx"),
    route("settings/security", "routes/settings.security.tsx"),
    route("stock", "routes/stock.tsx"),
    route("stock/move", "routes/stock.move.tsx"),
    route("stock/count", "routes/stock.count.tsx"),
    route("stock/titles/new", "routes/stock.titles.new.tsx"),
    route("stock/titles/:id", "routes/stock.titles.detail.tsx"),
    route("stock/locations/new", "routes/stock.locations.new.tsx"),
    route("stock/locations/:id", "routes/stock.locations.detail.tsx"),
    route("money", "routes/money.tsx"),
  ]),
  route("invoices/:id/file/:kind", "routes/invoices.file.ts"),
] satisfies RouteConfig;
