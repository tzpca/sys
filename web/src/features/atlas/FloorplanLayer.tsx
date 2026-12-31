import { useEffect, useState } from "react";
import { api } from "../../api/client";

export function FloorplanLayer({
  assetId,
  visible,
  canEdit,
  onToggle,
}: {
  assetId: string | null;
  visible: boolean;
  canEdit: boolean;
  onToggle: () => void;
}) {
  const [plans, setPlans] = useState<any[]>([]);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [fileName, setFileName] = useState("");
  const [contentBase64, setContentBase64] = useState("");

  useEffect(() => {
    if (!assetId) {
      setPlans([]);
      return;
    }
    api.get<{ items: any[] }>(`/api/v1/floorplans?assetId=${assetId}`).then((data) => setPlans(data.items)).catch(() => setPlans([]));
  }, [assetId]);

  useEffect(() => {
    const plan = plans[0];
    const version = plan?.versions?.[plan.versions.length - 1];
    if (!visible || !plan || !version) {
      setUrl(null);
      return;
    }
    let objectUrl: string | null = null;
    api.getBlob(`/api/v1/floorplans/${plan.id}/versions/${version.id}/image`)
      .then((blob) => {
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => setUrl(null));
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [plans, visible]);

  if (!assetId || plans.length === 0) {
    return canEdit && assetId ? (
      <FloorplanUpload assetId={assetId} fileName={fileName} setFileName={setFileName} contentBase64={contentBase64} setContentBase64={setContentBase64} error={error} setError={setError} onSaved={() => api.get<{ items: any[] }>(`/api/v1/floorplans?assetId=${assetId}`).then((data) => setPlans(data.items))} />
    ) : null;
  }

  return (
    <div className="stack">
      <button type="button" onClick={onToggle}>{visible ? "Hide floorplan" : "Floorplan"}</button>
      {visible && url ? <img className="floorplan-image" alt={plans[0].name} src={url} /> : null}
      {canEdit ? (
        <FloorplanUpload assetId={assetId} fileName={fileName} setFileName={setFileName} contentBase64={contentBase64} setContentBase64={setContentBase64} error={error} setError={setError} onSaved={() => api.get<{ items: any[] }>(`/api/v1/floorplans?assetId=${assetId}`).then((data) => setPlans(data.items))} />
      ) : null}
    </div>
  );
}

function FloorplanUpload({
  assetId, fileName, setFileName, contentBase64, setContentBase64, error, setError, onSaved,
}: {
  assetId: string;
  fileName: string;
  setFileName: (value: string) => void;
  contentBase64: string;
  setContentBase64: (value: string) => void;
  error: string;
  setError: (value: string) => void;
  onSaved: () => void;
}) {
  return (
    <div className="stack">
      <label>Floorplan image
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            setFileName(file.name);
            const buffer = await file.arrayBuffer();
            const bytes = new Uint8Array(buffer);
            let binary = "";
            bytes.forEach((value) => { binary += String.fromCharCode(value); });
            setContentBase64(btoa(binary));
          }}
        />
      </label>
      {error ? <p role="alert">{error}</p> : null}
      <button
        type="button"
        onClick={async () => {
          try {
            const asset = await api.get<{ spatialVersion?: number }>(`/api/v1/assets/${assetId}`);
            await api.postAtlas("/api/v1/floorplans", {
              assetId,
              name: fileName || "Floorplan",
              fileName,
              contentBase64,
              expectedVersions: { [assetId]: asset.spatialVersion ?? 1 },
            });
            setError("");
            onSaved();
          } catch (err) {
            setError(err instanceof Error ? err.message : "Unsupported floorplan");
          }
        }}
      >
        Attach floorplan
      </button>
    </div>
  );
}
