import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, type AuthUser, type Page } from "../../api/client";
import { ActionsMenu } from "../../components/ActionsMenu";
import { canMutate, formatArea, formatMoney, labelFor, occupancyIcon, occupancyLabel } from "../../format";
import {
  emptyDraftHistory,
  holdingEntityFilterId,
  pushDraft,
  redoDraft,
  reshapeDraftDecision,
  resolveAtlasSelection,
  undoDraft,
  type DraftHistory,
} from "../../../../src/modules/atlas/atlas-ui";
import { AtlasMap, draftPolygon, type AtlasConfig } from "./AtlasMap";
import { polygonVertices, type LatLng } from "./atlasDraw";
import { utcToday } from "./atlasState";
import { EditMode } from "./EditMode";
import { FallbackCanvas } from "./FallbackCanvas";
import { FloorplanLayer } from "./FloorplanLayer";
import { AtlasSideList } from "./AtlasSideList";
import { MergeStepper } from "./MergeStepper";
import { SplitStepper } from "./SplitStepper";

export function AtlasPage({ user }: { user: AuthUser }) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const mutate = canMutate(user.role);
  const [config, setConfig] = useState<AtlasConfig | null>(null);
  const [atlas, setAtlas] = useState<any>(null);
  const [hierarchy, setHierarchy] = useState<any>(null);
  const [entities, setEntities] = useState<Array<{ id: string; legalName: string }>>([]);
  const [failed, setFailed] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const [editMode, setEditMode] = useState(false);
  const [tool, setTool] = useState("pin");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [history, setHistory] = useState<Array<{ lat: string; lng: string }>>([]);
  const [future, setFuture] = useState<Array<{ lat: string; lng: string }>>([]);
  const [mobilePane, setMobilePane] = useState<"map" | "list">("map");
  const [floorplan, setFloorplan] = useState(params.get("floorplan") === "1");
  const [splitSpace, setSplitSpace] = useState<any>(null);
  const [mergeSpace, setMergeSpace] = useState<any>(null);
  const [preview, setPreview] = useState<any>(null);
  const [unlocatedMessage, setUnlocatedMessage] = useState<string | null>(null);
  const [draftHistory, setDraftHistory] = useState<DraftHistory<LatLng[]>>(emptyDraftHistory([]));
  const [highlights, setHighlights] = useState<string[]>([]);
  const [beforeSummary, setBeforeSummary] = useState("No saved location");
  const [floorplanOverlay, setFloorplanOverlay] = useState<{
    url: string;
    south: number;
    west: number;
    north: number;
    east: number;
    rotationDeg: number;
    opacity: number;
  } | null>(null);
  const layer = (params.get("layer") === "satellite" ? "satellite" : "street") as "street" | "satellite";
  const selected = params.get("select");
  const asOf = params.get("asOf") ?? utcToday();
  const holdingEntityId = holdingEntityFilterId(params.get("holdingEntityId")) ?? "";
  const draftPoints = draftHistory.present;

  const query = useMemo(() => {
    const next = new URLSearchParams();
    for (const key of ["portfolioId", "holdingEntityId", "assetId", "spaceType", "occupancy", "q", "asOf"]) {
      const value = params.get(key);
      if (value) next.set(key, value);
    }
    next.set("limit", "200");
    return next.toString();
  }, [params]);

  async function reload() {
    setConfig(await api.get<AtlasConfig>("/api/v1/atlas/config"));
    setAtlas(await api.get(`/api/v1/atlas?${query}`));
    setHierarchy(await api.get(`/api/v1/atlas/hierarchy?${query}`));
  }

  useEffect(() => { reload().catch(() => undefined); }, [query]);

  useEffect(() => {
    api.get<Page<{ id: string; legalName: string }>>("/api/v1/entities?limit=200")
      .then((page) => setEntities(page.items))
      .catch(() => setEntities([]));
  }, []);

  useEffect(() => {
    if (!editMode) return;
    setEditMode(false);
  }, [params.get("asOf")]);

  const onTilesFailed = useCallback(() => setFailed(true), []);

  function update(next: Record<string, string | null>) {
    const copy = new URLSearchParams(params);
    for (const [key, value] of Object.entries(next)) {
      if (!value) copy.delete(key);
      else copy.set(key, value);
    }
    setParams(copy);
  }

  const features = atlas?.features ?? [];
  const selectedFeature = features.find((feature: any) => `${feature.properties?.kind}:${feature.properties?.id}` === selected);
  const selectedAssetId = selectedFeature?.properties?.kind === "asset"
    ? selectedFeature.properties.id
    : selectedFeature?.properties?.assetId ?? params.get("assetId");
  const selection = resolveAtlasSelection({
    select: selected,
    features,
    unlocated: atlas?.unlocated ?? [],
    hierarchy: hierarchy?.items ?? [],
  });

  useEffect(() => {
    if (!selected) {
      setHighlights([]);
      return;
    }
    const [kind, id] = selected.split(":");
    if (kind === "party" || kind === "agreement") {
      api.get<any>(`/api/v1/atlas/locate?type=${kind}&id=${id}`).then((result) => {
        const ids = (result.targets ?? []).map((target: any) => `space:${target.id}`);
        setHighlights(ids);
      }).catch(() => setHighlights([]));
      return;
    }
    setHighlights([]);
  }, [selected]);

  const reshapeStatus = reshapeDraftDecision(selectedFeature?.geometry, draftPoints);

  useEffect(() => {
    if (!editMode || tool !== "reshape") return;
    if (reshapeStatus.preserveDraft) return;
    if (!reshapeStatus.allowed) {
      setDraftHistory(emptyDraftHistory([]));
      return;
    }
    const verts = polygonVertices(selectedFeature?.geometry);
    if (verts.length > 0) setDraftHistory(emptyDraftHistory(verts));
  }, [editMode, tool, selected, selectedFeature?.geometry, reshapeStatus.allowed, reshapeStatus.preserveDraft]);

  useEffect(() => {
    if (!selected) {
      setPreview(null);
      setUnlocatedMessage(null);
      return;
    }
    if (!atlas && !hierarchy) return;
    setUnlocatedMessage(selection.unlocatedMessage);
    if (!selection.openPreview || !selection.preview) {
      setPreview(null);
      return;
    }
    const props = selection.preview;
    setPreview(props);
    if (props.kind === "space" && props.id) {
      api.get(`/api/v1/spaces/${props.id}`).then((space: any) => setPreview({
        ...props,
        ...space,
        occupancy: (props as any).occupancy,
        tenantSummary: (props as any).tenantSummary ?? space.tenantSummary,
        tenant: (props as any).tenant ?? space.tenant,
      })).catch(() => undefined);
    }
  }, [selected, atlas, hierarchy, selection.openPreview, selection.unlocatedMessage, selection.preview?.id, selection.preview?.kind]);

  async function saveLocation() {
    if (tool === "reshape" && !reshapeStatus.allowed) {
      return;
    }
    if (tool === "split" && selectedFeature?.properties?.kind === "space") {
      setSplitSpace(selectedFeature.properties);
      return;
    }
    if (tool === "merge" && selectedFeature?.properties?.kind === "space") {
      setMergeSpace(selectedFeature.properties);
      return;
    }
    if (selectedFeature?.properties?.kind === "space" && draftPoints.length >= 3) {
      const space = await api.get<any>(`/api/v1/spaces/${selectedFeature.properties.id}`);
      await api.postAtlas(`/api/v1/spaces/${space.id}/geometry`, {
        geometry: draftPolygon(draftPoints),
        expectedVersions: { [space.id]: space.spatialVersion ?? 1 },
        effectiveDate: utcToday(),
        reason: "Map boundary update",
      });
    } else if (selectedAssetId) {
      const asset = await api.get<any>(`/api/v1/assets/${selectedAssetId}`);
      await api.postAtlas(`/api/v1/assets/${selectedAssetId}/location`, {
        pin: lat && lng ? { type: "Point", coordinates: [Number(lng), Number(lat)] } : undefined,
        boundary: draftPoints.length >= 3 ? draftPolygon(draftPoints) : undefined,
        expectedVersions: { [selectedAssetId]: asset.spatialVersion ?? 1 },
        effectiveDate: utcToday(),
        reason: "Map location update",
      });
    }
    setEditMode(false);
    setDraftHistory(emptyDraftHistory([]));
    await reload();
  }

  return (
    <section className="stack atlas-page">
      {!editMode ? (
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h1>Atlas</h1>
        <div className="row">
          <Link to="/assets">Properties</Link>
          <Link to="/assets?view=hierarchy">Space Hierarchy</Link>
          <Link to="/assets/atlas">Atlas</Link>
        </div>
      </div>
      ) : null}
      {mutate && !editMode ? (
        <ActionsMenu>
          <button type="button" onClick={() => {
            setEditMode(true);
            setBeforeSummary(selectedFeature ? `${selectedFeature.properties?.name ?? selectedFeature.properties?.code}` : "No selection");
          }}>Edit Map Boundaries</button>
        </ActionsMenu>
      ) : null}
      {editMode ? (
        <EditMode
          tool={tool}
          setTool={(next) => {
            setTool(next);
            if (next === "split" && selectedFeature?.properties?.kind === "space") {
              setSplitSpace(selectedFeature.properties);
            }
            if (next === "merge" && selectedFeature?.properties?.kind === "space") {
              setMergeSpace(selectedFeature.properties);
            }
          }}
          lat={lat}
          lng={lng}
          setLat={setLat}
          setLng={setLng}
          dirty={Boolean((lat && lng) || draftPoints.length > 0 || tool === "split" || tool === "merge")}
          reshapeBlockedReason={reshapeStatus.reason}
          summary={`Before: ${beforeSummary}. After: ${draftPoints.length >= 3 ? `${draftPoints.length} boundary vertices` : `pin ${lat}, ${lng}`}.`}
          onUndo={() => {
            if (draftHistory.past.length > 0) {
              setDraftHistory(undoDraft(draftHistory));
              return;
            }
            const prevPin = history.at(-1);
            if (!prevPin) return;
            setFuture([{ lat, lng }, ...future]);
            setHistory(history.slice(0, -1));
            setLat(prevPin.lat);
            setLng(prevPin.lng);
          }}
          onRedo={() => {
            if (draftHistory.future.length > 0) {
              setDraftHistory(redoDraft(draftHistory));
              return;
            }
            const next = future[0];
            if (!next) return;
            setHistory([...history, { lat, lng }]);
            setFuture(future.slice(1));
            setLat(next.lat);
            setLng(next.lng);
          }}
          onSave={() => { void saveLocation(); }}
          onDiscard={() => {
            setLat(""); setLng(""); setDraftHistory(emptyDraftHistory([])); setEditMode(false);
          }}
        />
      ) : null}
      {!editMode ? (
      <div className="row">
        <button type="button" className={layer === "street" ? "primary" : ""} onClick={() => update({ layer: "street" })}>Street</button>
        {config?.satellite.enabled ? (
          <button type="button" className={layer === "satellite" ? "primary" : ""} onClick={() => update({ layer: "satellite" })}>Satellite</button>
        ) : (
          <span>Satellite unavailable. Satellite imagery is turned off for this deployment.</span>
        )}
        <button type="button" onClick={() => setRetryToken((value) => value + 1)}>Reset extent</button>
        <button type="button" className="mobile-only" onClick={() => setMobilePane(mobilePane === "map" ? "list" : "map")}>
          {mobilePane === "map" ? "List" : "Map"}
        </button>
      </div>
      ) : null}
      {!editMode ? (
      <div className="row atlas-filters">
        <label>Holding Entity
          <select
            value={holdingEntityId}
            onChange={(e) => update({ holdingEntityId: holdingEntityFilterId(e.target.value) })}
          >
            <option value="">All holding entities</option>
            {entities.map((entity) => (
              <option key={entity.id} value={entity.id}>{entity.legalName}</option>
            ))}
          </select>
        </label>
        <label>Space type
          <select value={params.get("spaceType") ?? ""} onChange={(e) => update({ spaceType: e.target.value || null })}>
            <option value="">All types</option>
            {["residential", "commercial", "industrial", "land", "parking", "storage"].map((type) => (
              <option key={type} value={type}>{labelFor(type)}</option>
            ))}
          </select>
        </label>
        <label>Occupancy
          <select value={params.get("occupancy") ?? ""} onChange={(e) => update({ occupancy: e.target.value || null })}>
            <option value="">All</option>
            <option value="occupied">Occupied</option>
            <option value="partially_occupied">Partially occupied</option>
            <option value="vacant">Vacant</option>
            <option value="notice">Notice given</option>
          </select>
        </label>
        <label>Search<input value={params.get("q") ?? ""} onChange={(e) => update({ q: e.target.value || null })} /></label>
        <label>As of<input type="date" value={asOf} onChange={(e) => update({ asOf: e.target.value })} /></label>
        <button type="button" onClick={() => setParams(new URLSearchParams())}>Clear filters</button>
      </div>
      ) : null}
      <p className="legend">
        {["occupied", "partially_occupied", "vacant", "notice", "retired"].map((key) => (
          <span key={key}><span aria-hidden="true">{occupancyIcon(key)}</span> <span>{occupancyLabel(key)}</span></span>
        ))}
      </p>
      {unlocatedMessage ? <p role="status">{unlocatedMessage}</p> : null}
      {failed ? (
        <p role="status">
          Map tiles could not be loaded. Showing saved boundaries and the property list.
          <button type="button" onClick={() => { setFailed(false); setRetryToken((value) => value + 1); }}>Retry</button>
        </p>
      ) : null}
      <div className={`atlas-layout ${mobilePane}`}>
        <div className="atlas-map-pane">
          {failed || !config ? (
            <FallbackCanvas features={features} selected={selected} highlights={highlights} onSelect={(id) => { setHighlights([]); update({ select: id }); }} />
          ) : (
            <AtlasMap
              config={config}
              layer={layer}
              features={features}
              selected={selected}
              highlights={highlights}
              editMode={editMode}
              tool={tool}
              draftPoints={draftPoints}
              retryToken={retryToken}
              floorplanOverlay={floorplan ? floorplanOverlay : null}
              onSelect={(id) => { setHighlights([]); update({ select: id }); }}
              onMapClick={(nextLat, nextLng) => {
                setHistory([...history, { lat, lng }]);
                setFuture([]);
                setLat(String(nextLat));
                setLng(String(nextLng));
              }}
              onDraftChange={(points) => {
                setDraftHistory((current) => pushDraft(current, points));
              }}
              onTilesFailed={onTilesFailed}
            />
          )}
        </div>
        <div className="atlas-list-pane stack">
          {preview ? (
            <div className="card atlas-preview">
              <h2>{preview.name ?? preview.code}</h2>
              <p>{labelFor(preview.spaceType ?? "Property")} · {preview.totalAreaSqFt != null || preview.areaSqFt != null ? formatArea(preview.totalAreaSqFt ?? preview.areaSqFt) : "Area not recorded"}</p>
              <p>{occupancyIcon(preview.occupancy ?? preview.status)} {occupancyLabel(preview.occupancy ?? preview.status)}</p>
              {preview.tenantSummary ? <p>{preview.tenantSummary}</p> : null}
              <p>Tenant: {preview.tenant ?? "—"}</p>
              {preview.baseRentCents != null ? <p>{formatMoney(preview.baseRentCents, preview.currency)}</p> : null}
              <div className="row">
                {preview.kind === "space" || preview.assetId ? (
                  <Link to={preview.kind === "asset" ? `/assets/${preview.id}` : `/spaces/${preview.id}`}>Open dossier</Link>
                ) : (
                  <Link to={`/assets/${preview.id}`}>Open dossier</Link>
                )}
                <button type="button" onClick={() => navigate(`/assets?view=hierarchy&select=${selected ?? ""}`)}>Show in hierarchy</button>
              </div>
            </div>
          ) : null}
          {(atlas?.unlocated ?? []).length > 0 ? (
            <>
              <h2>Without a map location</h2>
              <ul>
                {(atlas?.unlocated ?? []).map((asset: any) => (
                  <li key={asset.id} className={selected === `asset:${asset.id}` ? "highlight" : ""}>
                    <Link to={`/assets/${asset.id}`}>{asset.name}</Link>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <FloorplanLayer
            assetId={selectedAssetId ?? (selection.kind === "asset" ? selection.id : selectedFeature?.properties?.assetId) ?? null}
            visible={floorplan}
            canEdit={mutate && editMode}
            onToggle={() => {
              const next = !floorplan;
              setFloorplan(next);
              update({ floorplan: next ? "1" : null });
            }}
            onOverlayChange={setFloorplanOverlay}
          />
          {hierarchy ? (
            <AtlasSideList
              items={hierarchy.items}
              selected={selected}
              onShowHierarchy={(id) => navigate(`/assets?view=hierarchy&select=${id}`)}
            />
          ) : null}
        </div>
      </div>
      <SplitStepper
        open={Boolean(splitSpace)}
        space={splitSpace}
        drawnSuccessors={draftPoints.length >= 3 ? [{ geometry: draftPolygon(draftPoints) }, {}] : undefined}
        onClose={() => setSplitSpace(null)}
      />
      <MergeStepper
        open={Boolean(mergeSpace)}
        space={mergeSpace}
        siblings={(hierarchy?.items ?? [])
          .filter((item: any) => item.asset.id === mergeSpace?.assetId)
          .flatMap((item: any) => item.spaces)}
        onClose={() => setMergeSpace(null)}
      />
    </section>
  );
}
