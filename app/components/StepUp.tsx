// Asks for a fresh passkey touch, then re-submits the form that needed it.
import { useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Fingerprint } from "lucide-react";
import { authenticate } from "~/lib/passkey";
import { useCsrf, Notice } from "./ui";

export function StepUpPrompt({ formRef, onDone }: { formRef?: RefObject<HTMLFormElement | null>; onDone?: () => void }) {
  const { t } = useTranslation();
  const csrf = useCsrf();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    const result = await authenticate("reauth", {}, csrf);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    if (onDone) onDone();
    else {
      const form = formRef?.current;
      form?.requestSubmit(form.querySelector<HTMLButtonElement>("[data-default-submit]") ?? undefined);
    }
  }

  return (
    <Notice tone="info">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p>{t("stepUp.body")}</p>
        <button type="button" className="btn btn-primary" onClick={confirm} disabled={busy}>
          <Fingerprint size={18} aria-hidden /> {t("stepUp.button")}
        </button>
      </div>
      {error ? <p className="mt-2 text-danger">{t(`passkey.errors.${error}`)}</p> : null}
    </Notice>
  );
}
