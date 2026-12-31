import { useEffect, useState } from "react";
import { api } from "../../api/client";

export function FilePreview({
  accessPath,
  contentType,
}: {
  accessPath: `/api/v1${string}`;
  contentType?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let objectUrl: string | null = null;
    api.post<{ url: string }>(accessPath, { purpose: "preview" })
      .then(async (access) => {
        const response = await fetch(access.url, { credentials: "include" });
        if (!response.ok) throw new Error("Unable to preview file");
        const blob = await response.blob();
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Unable to preview file"));
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [accessPath]);

  if (error) return <p>{error}</p>;
  if (!url) return <p>Loading preview…</p>;
  if (contentType?.startsWith("image/")) {
    return <img className="vault-preview" src={url} alt="Document preview" />;
  }
  return <iframe className="vault-preview" title="Document preview" src={url} sandbox="" />;
}

export async function downloadSigned(accessPath: `/api/v1${string}`) {
  const access = await api.post<{ url: string }>(accessPath, { purpose: "download" });
  const response = await fetch(access.url, { credentials: "include" });
  if (!response.ok) throw new Error("Unable to download file");
  const blob = await response.blob();
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = "document";
  link.click();
  URL.revokeObjectURL(href);
}
