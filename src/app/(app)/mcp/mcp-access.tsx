"use client";

import { useState, useTransition } from "react";
import { generateMcpToken, revokeOwnMcpToken } from "./actions";

type Props = {
  /** L'admin a déjà une URL active */
  hasToken: boolean;
  createdAt: string | null;
  lastUsedAt: string | null;
};

/** Génération de l'URL MCP personnelle : affichée une seule fois, régénérable et révocable. */
export default function McpAccess({ hasToken, createdAt, lastUsedAt }: Props) {
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function generate() {
    if (hasToken && !confirm("Générer une nouvelle URL ? L'ancienne cessera immédiatement de fonctionner dans vos assistants IA.")) return;
    startTransition(async () => {
      const res = await generateMcpToken();
      if ("error" in res) return alert(res.error);
      setUrl(`${window.location.origin}/api/mcp/${res.token}`);
    });
  }

  function revoke() {
    if (!confirm("Révoquer votre URL MCP ? Les assistants IA qui l'utilisent n'auront plus accès à la base.")) return;
    startTransition(async () => {
      await revokeOwnMcpToken();
      setUrl(null);
    });
  }

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied((c) => (c === what ? null : c)), 1500);
    } catch {
      prompt("Copiez (Ctrl+C) :", text);
    }
  }

  const cli = url ? `claude mcp add --transport http bonjour-ia-bdd ${url}` : "";

  return (
    <div className="card space-y-4">
      <div>
        <h2 className="font-medium">Mon URL MCP</h2>
        <p className="mt-1 text-sm text-slate-500">
          Branchez la base BONJOUR IA à un assistant IA (Claude, ChatGPT…) puis demandez-lui par exemple :{" "}
          <em>« Avec Bonjour IA BDD, extrais-moi tous les ingénieurs de Paris »</em>. L&apos;assistant voit les mêmes fiches que vous,
          et chaque fiche extraite compte dans le quota d&apos;exports de votre groupe. Les demandes faites par l&apos;assistant sont
          visibles par les administrateurs du groupe.
        </p>
      </div>

      {url ? (
        <div className="space-y-3 rounded-xl border border-brand/40 bg-indigo-50 p-4">
          <p className="text-sm font-semibold text-brand-dark">Copiez cette URL maintenant : elle ne sera plus affichée.</p>
          <div className="flex gap-2">
            <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="input font-mono text-xs" />
            <button type="button" onClick={() => copy(url, "url")} className="btn-primary btn-sm shrink-0">
              {copied === "url" ? "Copié ✓" : "Copier"}
            </button>
          </div>
          <div className="text-sm text-slate-700">
            <p className="font-medium">Dans Claude (web ou application)</p>
            <p>Paramètres → Connecteurs → <strong>Ajouter un connecteur personnalisé</strong> → nom « Bonjour IA BDD », collez l&apos;URL.</p>
            <p className="mt-2 font-medium">Dans Claude Code</p>
            <div className="mt-1 flex gap-2">
              <code className="min-w-0 flex-1 truncate rounded-lg bg-white px-3 py-2 text-xs">{cli}</code>
              <button type="button" onClick={() => copy(cli, "cli")} className="btn-secondary btn-sm shrink-0">
                {copied === "cli" ? "Copié ✓" : "Copier"}
              </button>
            </div>
          </div>
          <p className="text-xs text-slate-500">
            Cette URL donne accès à la base avec vos droits : ne la partagez pas. En cas de doute, régénérez-la.
          </p>
        </div>
      ) : hasToken ? (
        <p className="text-sm text-slate-600">
          URL active, créée le {createdAt}
          {lastUsedAt ? `, dernière utilisation le ${lastUsedAt}` : ", jamais utilisée"}. Pour des raisons de sécurité, elle n&apos;est
          pas réaffichée : régénérez-la si vous l&apos;avez perdue.
        </p>
      ) : (
        <p className="text-sm text-slate-600">Vous n&apos;avez pas encore d&apos;URL MCP.</p>
      )}

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={generate} disabled={pending} className="btn-primary">
          {hasToken || url ? "Régénérer mon URL" : "Générer mon URL MCP"}
        </button>
        {(hasToken || url) && (
          <button type="button" onClick={revoke} disabled={pending} className="btn-secondary">
            Révoquer
          </button>
        )}
      </div>
    </div>
  );
}
