import { useEffect, useMemo, useState } from "react";
import { api } from "../../api/client";
import {
  cornersFromOverlayBounds,
  parseOverlayPlacement,
} from "../../../../src/modules/atlas/atlas-ui";

interface SpaceOption {
  id: string;
  code: string;
  name: string;
}

interface OverlayPreview {
  url: string;
  south: number;
  west: number;
  north: number;
  east: number;
  rotationDeg: number;
  opacity: number;
}

export function FloorplanLayer({
  assetId,
  visible,
  canEdit,
  onToggle,
  onOverlayChange,
}: {
  assetId: string | null;
  visible: boolean;
  canEdit: boolean;
  onToggle: () => void;
  onOverlayChange?: (overlay: OverlayPreview | null) => void;
}) {
  const [plans, setPlans] = useState<any[]>([]);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [fileName, setFileName] = useState("");
  const [contentBase64, setContentBase64] = useState("");
  const [spaces, setSpaces] = useState<SpaceOption[]>([]);
  const [attachSpaceId, setAttachSpaceId] = useState("");
  const [assignSpaceId, setAssignSpaceId] = useState("");
  const [south, setSouth] = useState("");
  const [west, setWest] = useState("");
  const [north, setNorth] = useState("");
  const [east, setEast] = useState("");
  const [rotationDeg, setRotationDeg] = useState("0");
  const [opacity, setOpacity] = useState("1");

  async function reloadPlans() {
    if (!assetId) {
      setPlans([]);
      return;
    }
    const data = await api.get<{ items: any[] }>(`/api/v1/floorplans?assetId=${assetId}`);
    setPlans(data.items);
  }

  useEffect(() => {
    if (!assetId) {
      setPlans([]);
      setSpaces([]);
      return;
    }
    reloadPlans().catch(() => setPlans([]));
    api.get<{ items: Array<{ id: string; code: string; name: string; children?: any[] }> }>(`/api/v1/assets/${assetId}/space-tree`)
      .then((data) => setSpaces(flattenSpaces(data.items)))
      .catch(() => setSpaces([]));
  }, [assetId]);

  const plan = plans[0];
  const version = plan?.versions?.[plan.versions.length - 1];

  useEffect(() => {
    const corners = cornersFromOverlayBounds(version?.overlayBounds);
    setSouth(corners ? String(corners.south) : "");
    setWest(corners ? String(corners.west) : "");
    setNorth(corners ? String(corners.north) : "");
    setEast(corners ? String(corners.east) : "");
    setRotationDeg(String(version?.rotationDeg ?? 0));
    setOpacity(String(version?.opacity ?? 1));
    setAssignSpaceId(plan?.spaceId ?? "");
  }, [plan?.id, version?.id]);

  useEffect(() => {
    if (!visible || !plan || !version) {
      setUrl(null);
      onOverlayChange?.(null);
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

  const overlay = useMemo(() => {
    const corners = cornersFromOverlayBounds({
      south: Number(south),
      west: Number(west),
      north: Number(north),
      east: Number(east),
    });
    if (!url || !corners) return null;
    return {
      url,
      ...corners,
      rotationDeg: Number(rotationDeg) || 0,
      opacity: Number(opacity),
    };
  }, [url, south, west, north, east, rotationDeg, opacity]);

  useEffect(() => {
    onOverlayChange?.(visible ? overlay : null);
  }, [overlay, visible, onOverlayChange]);

  if (!assetId) return null;

  if (plans.length === 0) {
    return canEdit ? (
      <FloorplanUpload
        assetId={assetId}
        spaces={spaces}
        spaceId={attachSpaceId}
        setSpaceId={setAttachSpaceId}
        fileName={fileName}
        setFileName={setFileName}
        contentBase64={contentBase64}
        setContentBase64={setContentBase64}
        error={error}
        setError={setError}
        onSaved={() => reloadPlans()}
      />
    ) : null;
  }

  return (
    <div className="stack">
      <h2>Floorplan</h2>
      <button type="button" onClick={onToggle}>{visible ? "Hide floorplan" : "Floorplan"}</button>
      {visible && url ? (
        <img
          className="floorplan-image"
          alt={plan.name}
          src={url}
          style={{ opacity: Number(opacity) || 1, transform: `rotate(${Number(rotationDeg) || 0}deg)` }}
        />
      ) : null}
      {canEdit ? (
        <>
          <FloorplanUpload
            assetId={assetId}
            spaces={spaces}
            spaceId={attachSpaceId}
            setSpaceId={setAttachSpaceId}
            fileName={fileName}
            setFileName={setFileName}
            contentBase64={contentBase64}
            setContentBase64={setContentBase64}
            error={error}
            setError={setError}
            onSaved={() => reloadPlans()}
          />
          <div className="stack floorplan-placement">
            <h3>Position floorplan</h3>
            <label>South<input value={south} onChange={(e) => setSouth(e.target.value)} /></label>
            <label>West<input value={west} onChange={(e) => setWest(e.target.value)} /></label>
            <label>North<input value={north} onChange={(e) => setNorth(e.target.value)} /></label>
            <label>East<input value={east} onChange={(e) => setEast(e.target.value)} /></label>
            <label>Rotation (0–359°)
              <input type="number" min={0} max={359} step={1} value={rotationDeg} onChange={(e) => setRotationDeg(e.target.value)} />
            </label>
            <label>Opacity (0–1)
              <input type="number" min={0} max={1} step={0.05} value={opacity} onChange={(e) => setOpacity(e.target.value)} />
            </label>
            {error ? <p role="alert">{error}</p> : null}
            <button
              type="button"
              onClick={async () => {
                try {
                  const placement = parseOverlayPlacement({ south, west, north, east, rotationDeg, opacity });
                  await api.postAtlas(`/api/v1/floorplans/${plan.id}/overlay`, {
                    overlayBounds: placement.overlayBounds,
                    rotationDeg: placement.rotationDeg,
                    opacity: placement.opacity,
                    expectedVersions: { [plan.id]: plan.currentVersionNumber ?? version?.versionNumber ?? 1 },
                  });
                  setError("");
                  await reloadPlans();
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Unable to save floorplan placement");
                }
              }}
            >
              Save floorplan placement
            </button>
            <label>Indoor Space
              <select value={assignSpaceId} onChange={(e) => setAssignSpaceId(e.target.value)}>
                <option value="">Select a Space</option>
                {spaces.map((space) => (
                  <option key={space.id} value={space.id}>{space.code} {space.name}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={!assignSpaceId}
              onClick={async () => {
                try {
                  const space = await api.get<{ id: string; spatialVersion?: number }>(`/api/v1/spaces/${assignSpaceId}`);
                  await api.postAtlas(`/api/v1/spaces/${space.id}/geometry`, {
                    floorplanId: plan.id,
                    expectedVersions: { [space.id]: space.spatialVersion ?? 1 },
                    reason: "Assign indoor floorplan",
                  });
                  setError("");
                  await reloadPlans();
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Unable to assign indoor Space");
                }
              }}
            >
              Assign indoor Space
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}

function flattenSpaces(nodes: Array<{ id: string; code: string; name: string; children?: any[] }>): SpaceOption[] {
  const items: SpaceOption[] = [];
  for (const node of nodes) {
    items.push({ id: node.id, code: node.code, name: node.name });
    if (node.children?.length) items.push(...flattenSpaces(node.children));
  }
  return items;
}

function FloorplanUpload({
  assetId, spaces, spaceId, setSpaceId, fileName, setFileName, contentBase64, setContentBase64, error, setError, onSaved,
}: {
  assetId: string;
  spaces: SpaceOption[];
  spaceId: string;
  setSpaceId: (value: string) => void;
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
      <label>Attach to Space
        <select value={spaceId} onChange={(e) => setSpaceId(e.target.value)}>
          <option value="">Asset only</option>
          {spaces.map((space) => (
            <option key={space.id} value={space.id}>{space.code} {space.name}</option>
          ))}
        </select>
      </label>
      {error ? <p role="alert">{error}</p> : null}
      <button
        type="button"
        onClick={async () => {
          try {
            const asset = await api.get<{ spatialVersion?: number }>(`/api/v1/assets/${assetId}`);
            await api.postAtlas("/api/v1/floorplans", {
              assetId,
              spaceId: spaceId || null,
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
