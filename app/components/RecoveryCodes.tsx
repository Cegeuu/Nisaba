import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, Printer } from "lucide-react";

/** Shows freshly made recovery codes once, with print and download. */
export function RecoveryCodes({ codes, onDone, doneLabel }: { codes: string[]; onDone: () => void; doneLabel: string }) {
  const { t } = useTranslation();
  const [saved, setSaved] = useState(false);

  function download() {
    const text = `${t("recovery.fileTitle")}\n${new Date().toISOString().slice(0, 10)}\n\n${codes.join("\n")}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "nisaba-herstelcodes.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div>
      <h2 className="text-heading">{t("recovery.title")}</h2>
      <p className="mt-2 text-ink-muted">{t("recovery.body")}</p>
      <ol className="tabular mt-5 grid grid-cols-2 gap-2 rounded-md bg-surface-sunken p-4 font-mono text-label print:bg-transparent">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ol>
      <div className="mt-4 flex flex-wrap gap-2 print:hidden">
        <button type="button" className="btn btn-secondary" onClick={() => window.print()}>
          <Printer size={18} aria-hidden /> {t("recovery.print")}
        </button>
        <button type="button" className="btn btn-secondary" onClick={download}>
          <Download size={18} aria-hidden /> {t("recovery.download")}
        </button>
      </div>
      <label className="mt-6 flex items-start gap-3 print:hidden">
        <input type="checkbox" className="mt-1 h-5 w-5 accent-lapis" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        <span>{t("recovery.confirm")}</span>
      </label>
      <button type="button" className="btn btn-primary mt-6 w-full print:hidden" disabled={!saved} onClick={onDone}>
        {doneLabel}
      </button>
    </div>
  );
}
