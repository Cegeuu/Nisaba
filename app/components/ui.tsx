import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { useTranslation } from "react-i18next";
import { useRootData } from "~/root";

/** Hidden per-session form token. Put it in every form that changes something. */
export function CsrfInput() {
  const data = useRootData();
  return <input type="hidden" name="_csrf" value={data?.csrf ?? ""} />;
}

export function useCsrf() {
  return useRootData()?.csrf ?? null;
}

type FieldProps = {
  label: string;
  name: string;
  error?: string | null;
  hint?: ReactNode;
  className?: string;
};

function FieldShell({ label, error, hint, className, id, children }: Omit<FieldProps, "name"> & { id: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className={className}>
      <label htmlFor={id} className="label">
        {label}
      </label>
      {children}
      {hint && !error ? (
        <p id={`${id}-hint`} className="mt-1 text-caption text-ink-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="mt-1 text-caption text-danger" role="alert">
          {t(`errors.${error}`, { defaultValue: t("errors.invalid") })}
        </p>
      ) : null}
    </div>
  );
}

export function TextField({ label, name, error, hint, className, ...input }: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <FieldShell label={label} error={error} hint={hint} className={className} id={id}>
      <input
        id={id}
        name={name}
        className="input"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        {...input}
      />
    </FieldShell>
  );
}

export function SelectField({ label, name, error, hint, className, children, ...select }: FieldProps & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <FieldShell label={label} error={error} hint={hint} className={className} id={id}>
      <select id={id} name={name} className="input" aria-invalid={error ? true : undefined} {...select}>
        {children}
      </select>
    </FieldShell>
  );
}

export function TextAreaField({ label, name, error, hint, className, ...area }: FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <FieldShell label={label} error={error} hint={hint} className={className} id={id}>
      <textarea id={id} name={name} className="input min-h-24" aria-invalid={error ? true : undefined} {...area} />
    </FieldShell>
  );
}

export function CheckboxField({ label, name, hint, defaultChecked }: { label: string; name: string; hint?: ReactNode; defaultChecked?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <input id={id} type="checkbox" name={name} defaultChecked={defaultChecked} className="mt-1 h-5 w-5 rounded-sm accent-lapis" />
      <div>
        <label htmlFor={id} className="label mb-0">
          {label}
        </label>
        {hint ? <p className="text-caption text-ink-muted">{hint}</p> : null}
      </div>
    </div>
  );
}

export function PageHeader({ title, eyebrow, action }: { title: string; eyebrow?: string; action?: ReactNode }) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow ? <p className="eyebrow mb-1">{eyebrow}</p> : null}
        <h1 className="text-display-l">{title}</h1>
      </div>
      {action}
    </header>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`card p-4 md:p-6 ${className}`}>{children}</section>;
}

export function Notice({ tone = "info", children }: { tone?: "info" | "success" | "danger" | "warning"; children: ReactNode }) {
  const styles = {
    info: "bg-lapis-soft text-ink",
    success: "bg-success-soft text-ink",
    danger: "bg-danger-soft text-ink",
    warning: "bg-gold-soft text-ink",
  }[tone];
  return (
    <div className={`rounded-md px-4 py-3 ${styles}`} role={tone === "danger" ? "alert" : "status"}>
      {children}
    </div>
  );
}

export function Badge({ tone, children }: { tone: "neutral" | "lapis" | "success" | "danger" | "clay" | "gold"; children: ReactNode }) {
  const styles = {
    neutral: "bg-surface-sunken text-ink",
    lapis: "bg-lapis-soft text-ink",
    success: "bg-success-soft text-success",
    danger: "bg-danger-soft text-danger",
    clay: "bg-clay-soft text-clay",
    gold: "bg-gold-soft text-ink",
  }[tone];
  return <span className={`inline-flex items-center rounded-sm px-2 py-0.5 text-label font-medium ${styles}`}>{children}</span>;
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center px-6 py-14 text-center">
      <img src="/brand/nisaba-star-ink.svg" alt="" className="mb-4 h-10 w-10 opacity-70 dark:invert" />
      <h2 className="text-heading">{title}</h2>
      <p className="mt-2 max-w-md text-ink-muted">{body}</p>
      {action ? <div className="mt-6">{action}</div> : null}
    </div>
  );
}

/** Three wedges, the house loading motif. Static under reduced motion. */
export function Wedges({ label }: { label: string }) {
  return (
    <span role="status" aria-label={label} className="inline-flex items-center gap-1">
      {[0, 1, 2].map((i) => (
        <svg key={i} viewBox="0 0 10 10" className={`h-2.5 w-2.5 fill-current animate-pulse motion-reduce:animate-none`} aria-hidden>
          <path d="M1 1 L9 1 L5 9 Z" />
        </svg>
      ))}
    </span>
  );
}
