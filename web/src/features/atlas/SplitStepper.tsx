import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api/client";
import { Drawer } from "../../components/Drawer";
import { Stepper } from "../../components/Stepper";
import { formatArea, formatDate } from "../../format";
import { utcToday } from "./atlasState";
import {
  allocatedAreaSqFt,
  geometryFromPieces,
  geometryFromRing,
  ringFromGeometry,
  ringsFromGeometry,
  splitIssues,
  splitPiecesByLine,
  splitPolygonByLine,
  type RingPoint,
} from "./splitGeometry";
import { SplitPreviewMap } from "./SplitPreviewMap";

const STEPS = ["1. Check current space", "2. Define new spaces", "3. Review changes", "4. Confirm"];

export function SplitStepper({
  open, space, onClose, drawnSuccessors,
}: { open: boolean; space: any; onClose: () => void; drawnSuccessors?: Array<{ geometry?: unknown }> }) {
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [reason, setReason] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(utcToday());
  const [remainder, setRemainder] = useState("0");
  const [successors, setSuccessors] = useState([
    { code: "", name: "", areaSqFt: "" },
    { code: "", name: "", areaSqFt: "" },
  ]);
  const [assignments, setAssignments] = useState<Record<string, number>>({});
  const [preview, setPreview] = useState<any>(null);
  const [detail, setDetail] = useState<any>(null);
  const [resolution, setResolution] = useState<"none" | "continue">("none");
  const [error, setError] = useState("");
  const [line, setLine] = useState<RingPoint[]>([]);
  const [pieces, setPieces] = useState<RingPoint[][]>([]);
  const [pieceOwner, setPieceOwner] = useState<number[]>([]);
  const [floorplanUrl, setFloorplanUrl] = useState<string | null>(null);

  useEffect(() => {
    setStep(0);
    setReason("");
    setEffectiveDate(utcToday());
    setRemainder("0");
    setSuccessors([{ code: "", name: "", areaSqFt: "" }, { code: "", name: "", areaSqFt: "" }]);
    setAssignments({});
    setPreview(null);
    setDetail(null);
    setResolution("none");
    setError("");
    setLine([]);
    setPieces([]);
    setPieceOwner([]);
    if (open && space?.id) {
      api.post(`/api/v1/spaces/${space.id}/split/preview`, { effectiveDate: utcToday() })
        .then(setPreview)
        .catch((err) => setError(err instanceof Error ? err.message : "Unable to preview split"));
      api.get<any>(`/api/v1/spaces/${space.id}`).then((loaded) => {
        setDetail(loaded);
        const drawn = (drawnSuccessors ?? []).flatMap((item) => ringsFromGeometry(item.geometry as any));
        if (drawn.length > 0) {
          setPieces(drawn);
          setPieceOwner(drawn.map((_, index) => Math.min(index, 1)));
        }
      }).catch((err) => setError(err instanceof Error ? err.message : "Unable to load space"));
    }
  }, [space?.id, open]);

  const source = detail ?? space;
  const mapRing = useMemo(
    () => ringFromGeometry(source?.geometryGeoJson ?? source?.geometry ?? preview?.geometry),
    [source, preview],
  );
  const floorplanRing = useMemo(
    () => ringFromGeometry(source?.floorplanGeometry),
    [source],
  );
  const parentRing = mapRing.length >= 3 ? mapRing : floorplanRing;
  useEffect(() => {
    if (!source?.floorplanId) {
      setFloorplanUrl(null);
      return;
    }
    let revoked: string | null = null;
    api.get<any>(`/api/v1/floorplans/${source.floorplanId}`).then(async (plan) => {
      const version = plan.versions?.find((item: any) => item.versionNumber === plan.currentVersionNumber) ?? plan.versions?.[0];
      if (!version) return;
      const blob = await api.getBlob(`/api/v1/floorplans/${plan.id}/versions/${version.id}/image`);
      revoked = URL.createObjectURL(blob);
      setFloorplanUrl(revoked);
    }).catch(() => setFloorplanUrl(null));
    return () => {
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [source?.floorplanId]);
  const sourceArea = Number(source?.areaSqFt ?? source?.totalAreaSqFt ?? 0) || null;

  const addPoint = useCallback((point: RingPoint) => setLine((current) => [...current, point]), []);
  const assignPiece = useCallback((index: number) => {
    setPieceOwner((current) => {
      const next = [...current];
      next[index] = ((next[index] ?? 0) + 1) % successors.length;
      refreshAreas(pieces, next);
      return next;
    });
  }, [successors.length, pieces, parentRing, sourceArea]);

  function successorPayload() {
    return successors.map((item, index) => {
      const owned = pieces.filter((_, pieceIndex) => (pieceOwner[pieceIndex] ?? 0) === index);
      const geometry = owned.length > 0 ? geometryFromPieces(owned) : drawnSuccessors?.[index]?.geometry;
      return {
        code: item.code,
        name: item.name,
        areaSqFt: item.areaSqFt === "" ? null : Number(item.areaSqFt),
        geometry,
      };
    });
  }

  const issues = splitIssues(parentRing, pieces);
  const blockingGeometry = issues.outside || issues.overlap;

  function refreshAreas(nextPieces: RingPoint[][], owners: number[]) {
    setSuccessors((current) => current.map((item, index) => {
      const owned = nextPieces.filter((_, pieceIndex) => (owners[pieceIndex] ?? 0) === index);
      const area = owned.reduce((sum, piece) => sum + allocatedAreaSqFt(piece, parentRing, sourceArea), 0);
      return { ...item, areaSqFt: area ? String(area) : item.areaSqFt };
    }));
  }

  async function loadPreview() {
    setPreview(await api.post(`/api/v1/spaces/${space.id}/split/preview`, {
      successors: successorPayload(),
      childAssignments: Object.entries(assignments).map(([childSpaceId, successorIndex]) => ({ childSpaceId, successorIndex })),
      commonAreaRemainderSqFt: Number(remainder || 0),
      occupancyResolution: resolution,
      effectiveDate,
      reason,
    }));
  }

  const finishLine = useCallback(() => {
    if (parentRing.length < 3 || line.length < 2) return;
    const base = pieces.length > 0 ? pieces : [parentRing];
    const next = pieces.length > 0 ? splitPiecesByLine(base, line) : (splitPolygonByLine(parentRing, line) ?? null);
    if (!next || (Array.isArray(next) && next.length === base.length && pieces.length > 0 && next === base)) {
      if (!next) {
        setError("The split line must cross the parent boundary.");
        return;
      }
    }
    const resolved = Array.isArray(next) ? next : [];
    if (resolved.length < 2 && pieces.length === 0) {
      setError("The split line must cross the parent boundary.");
      return;
    }
    if (pieces.length > 0 && resolved.length === pieces.length) {
      setError("The split line must cross an existing piece.");
      return;
    }
    const owners = resolved.map((_, index) => Math.min(index, successors.length - 1));
    setPieces(resolved);
    setPieceOwner(owners);
    setLine([]);
    refreshAreas(resolved, owners);
    setError("");
  }, [parentRing, line, pieces, successors.length, sourceArea]);

  const labels = successors.map((item, index) => {
    const owned = pieces.filter((_, pieceIndex) => (pieceOwner[pieceIndex] ?? 0) === index);
    const area = owned.reduce((sum, piece) => sum + allocatedAreaSqFt(piece, parentRing, sourceArea), 0);
    return `${item.code || `Successor ${index + 1}`} · ${item.areaSqFt ? formatArea(Number(item.areaSqFt)) : area ? formatArea(area) : "Area not recorded"}`;
  });

  const showMap = parentRing.length >= 3 || Boolean(floorplanUrl);

  return (
    <Drawer title="Split space" open={open} onClose={onClose}>
      <Stepper steps={STEPS} current={step}>
        {error ? <p role="alert">{error}</p> : null}
        {step === 0 ? (
          <div className="stack">
            <p>{source?.code} {source?.name}</p>
            {preview?.blockingConflicts?.map((item: any) => (
              <p key={item.id}>Occupancy conflict: <a href={`/agreements/${item.id}`}>{item.code}</a></p>
            ))}
            {preview?.continuityAvailable ? <p>Continuity is available for the occupying agreement.</p> : null}
            <button type="button" onClick={() => { setError(""); setStep(1); }}>Next</button>
          </div>
        ) : null}
        {step === 1 ? (
          <div className="stack">
            {showMap ? (
              <>
                <SplitPreviewMap
                  parent={parentRing}
                  pieces={pieces}
                  labels={pieces.map((_, index) => labels[pieceOwner[index] ?? 0] ?? `Piece ${index + 1}`)}
                  line={line}
                  floorplanUrl={floorplanUrl}
                  floorplanOnly={mapRing.length < 3 && Boolean(floorplanUrl)}
                  onAddPoint={addPoint}
                  onFinishLine={finishLine}
                  onAssign={assignPiece}
                />
                <div className="row">
                  <button type="button" onClick={finishLine}>Finish line</button>
                  <button type="button" onClick={() => { setLine([]); setPieces([]); setPieceOwner([]); }}>Clear line</button>
                </div>
                {issues.outside ? <p role="alert">A successor lies outside the parent boundary.</p> : null}
                {issues.overlap ? <p role="alert">Successor areas overlap.</p> : null}
                {issues.gap ? <p role="status">The successors leave a gap in the parent area.</p> : null}
              </>
            ) : (
              <div className="split-schematic">
                {successors.map((item, index) => (
                  <div key={index} className="kpi" style={{ flex: Number(item.areaSqFt) || 1 }}>
                    {(item.code || `Successor ${index + 1}`)} · {item.areaSqFt ? formatArea(Number(item.areaSqFt)) : "Area not recorded"}
                  </div>
                ))}
              </div>
            )}
            {successors.map((item, index) => (
              <div key={index} className="stack">
                <label>Successor {index + 1} code<input value={item.code} onChange={(e) => {
                  const next = [...successors]; next[index] = { ...item, code: e.target.value }; setSuccessors(next);
                }} /></label>
                <label>Name<input value={item.name} onChange={(e) => {
                  const next = [...successors]; next[index] = { ...item, name: e.target.value }; setSuccessors(next);
                }} /></label>
                <label>Area (sq ft)<input value={item.areaSqFt} onChange={(e) => {
                  const next = [...successors]; next[index] = { ...item, areaSqFt: e.target.value }; setSuccessors(next);
                }} /></label>
              </div>
            ))}
            {(preview?.children ?? source?.children ?? []).map((child: any) => (
              <label key={child.id}>Assign {child.code}
                <select value={assignments[child.id] ?? ""} onChange={(e) => setAssignments({ ...assignments, [child.id]: Number(e.target.value) })}>
                  <option value="">Select successor</option>
                  {successors.map((_, index) => <option key={index} value={index}>Successor {index + 1}</option>)}
                </select>
              </label>
            ))}
            <label>Common-area remainder<input value={remainder} onChange={(e) => setRemainder(e.target.value)} /></label>
            <label>Effective date<input type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} /></label>
            <label>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            {preview?.continuityAvailable ? (
              <label>Occupancy
                <select value={resolution} onChange={(e) => setResolution(e.target.value as "none" | "continue")}>
                  <option value="none">Keep blocked</option>
                  <option value="continue">Continue occupancy</option>
                </select>
              </label>
            ) : null}
            <button type="button" onClick={() => setStep(0)}>Back</button>
            <button type="button" onClick={async () => {
              try {
                if (successors.some((item) => !item.code.trim() || !item.name.trim())) {
                  setError("Each successor needs a code and name");
                  return;
                }
                if (blockingGeometry) {
                  setError("Fix the split geometry before reviewing.");
                  return;
                }
                await loadPreview();
                setError("");
                setStep(2);
              } catch (err) {
                setError(err instanceof Error ? err.message : "Unable to preview split");
              }
            }}>Review changes</button>
          </div>
        ) : null}
        {step === 2 ? (
          <div className="stack">
            <p>Split {source?.code} into {successors.map((item) => item.code).join(", ")} on {formatDate(effectiveDate)}.</p>
            {preview?.blockingConflicts?.map((item: any) => (
              <p key={item.id}>Blocked by agreement {item.code}</p>
            ))}
            <button type="button" onClick={() => setStep(1)}>Back</button>
            <button type="button" onClick={() => setStep(3)}>Confirm</button>
          </div>
        ) : null}
        {step === 3 ? (
          <div className="stack">
            <p>Source: {source?.code} {source?.name}</p>
            <ul>{successors.map((item) => <li key={item.code}>{item.code} {item.name} · {item.areaSqFt ? formatArea(Number(item.areaSqFt)) : "—"}</li>)}</ul>
            <p>Effective date: {formatDate(effectiveDate)}</p>
            <p>Reason: {reason || "—"}</p>
            <p>Occupancy resolution: {resolution === "continue" ? "Continue occupancy" : "Keep blocked"}</p>
            <button type="button" onClick={() => setStep(2)}>Back</button>
            <button className="primary" type="button" onClick={async () => {
              try {
                const expected: Record<string, number> = {};
                const history = await api.get<{ versions: Array<{ versionNumber: number }> }>(`/api/v1/spaces/${space.id}/spatial-history`);
                expected[space.id] = history.versions.at(-1)?.versionNumber ?? 1;
                for (const child of preview?.children ?? source?.children ?? []) {
                  const childHistory = await api.get<{ versions: Array<{ versionNumber: number }> }>(`/api/v1/spaces/${child.id}/spatial-history`);
                  expected[child.id] = childHistory.versions.at(-1)?.versionNumber ?? 1;
                }
                const result = await api.postAtlas<{ successors: Array<{ id: string }> }>(`/api/v1/spaces/${space.id}/split`, {
                  successors: successorPayload(),
                  childAssignments: Object.entries(assignments).map(([childSpaceId, successorIndex]) => ({ childSpaceId, successorIndex })),
                  commonAreaRemainderSqFt: Number(remainder || 0),
                  occupancyResolution: resolution,
                  expectedVersions: expected,
                  effectiveDate,
                  reason,
                });
                onClose();
                navigate(`/spaces/${result.successors[0].id}`);
              } catch (err) {
                setError(err instanceof Error ? err.message : "Unable to split");
              }
            }}>Save split</button>
          </div>
        ) : null}
      </Stepper>
    </Drawer>
  );
}

export { geometryFromRing };
