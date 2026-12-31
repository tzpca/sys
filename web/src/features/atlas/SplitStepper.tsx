import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api/client";
import { Drawer } from "../../components/Drawer";
import { Stepper } from "../../components/Stepper";
import { formatArea, formatDate } from "../../format";
import { utcToday } from "./atlasState";
import {
  geometryFromRing,
  polygonArea,
  ringFromGeometry,
  splitIssues,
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
  const [resolution, setResolution] = useState<"none" | "continue">("none");
  const [error, setError] = useState("");
  const [line, setLine] = useState<RingPoint[]>([]);
  const [pieces, setPieces] = useState<RingPoint[][]>([]);
  const [pieceOwner, setPieceOwner] = useState<number[]>([0, 1]);

  useEffect(() => {
    setStep(0);
    setReason("");
    setEffectiveDate(utcToday());
    setRemainder("0");
    setSuccessors([{ code: "", name: "", areaSqFt: "" }, { code: "", name: "", areaSqFt: "" }]);
    setAssignments({});
    setPreview(null);
    setResolution("none");
    setError("");
    setLine([]);
    setPieces([]);
    setPieceOwner([0, 1]);
    if (open && space?.id) {
      api.post(`/api/v1/spaces/${space.id}/split/preview`, { effectiveDate: utcToday() })
        .then(setPreview)
        .catch((err) => setError(err instanceof Error ? err.message : "Unable to preview split"));
      api.get<any>(`/api/v1/spaces/${space.id}`).then((detail) => {
        const ring = ringFromGeometry(detail.geometryGeoJson ?? detail.geometry);
        if (ring.length >= 3) setPieces([]);
      }).catch(() => undefined);
    }
  }, [space?.id, open]);

  const parentRing = useMemo(() => ringFromGeometry(space?.geometryGeoJson ?? space?.geometry ?? preview?.geometry), [space, preview]);

  function successorPayload() {
    return successors.map((item, index) => {
      const owned = pieces.filter((_, pieceIndex) => (pieceOwner[pieceIndex] ?? 0) === index);
      const geometry = owned[0] ? geometryFromRing(owned[0]) : drawnSuccessors?.[index]?.geometry;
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

  function finishLine() {
    if (parentRing.length < 3 || line.length < 2) return;
    const split = splitPolygonByLine(parentRing, line);
    if (!split) {
      setError("The split line must cross the parent boundary.");
      return;
    }
    setPieces(split);
    setPieceOwner([0, 1]);
    setSuccessors((current) => current.map((item, index) => ({
      ...item,
      areaSqFt: item.areaSqFt || String(Math.round(polygonArea(split[index] ?? []) * 1_000_000) || item.areaSqFt),
    })));
    setError("");
  }

  return (
    <Drawer title="Split space" open={open} onClose={onClose}>
      <Stepper steps={STEPS} current={step}>
        {error ? <p role="alert">{error}</p> : null}
        {step === 0 ? (
          <div className="stack">
            <p>{space?.code} {space?.name}</p>
            {preview?.blockingConflicts?.map((item: any) => (
              <p key={item.id}>Occupancy conflict: <a href={`/agreements/${item.id}`}>{item.code}</a></p>
            ))}
            {preview?.continuityAvailable ? <p>Continuity is available for the occupying agreement.</p> : null}
            <button type="button" onClick={() => { setError(""); setStep(1); }}>Next</button>
          </div>
        ) : null}
        {step === 1 ? (
          <div className="stack">
            {parentRing.length >= 3 ? (
              <>
                <SplitPreviewMap
                  parent={parentRing}
                  pieces={pieces}
                  labels={successors.map((item, index) => `${item.code || `Successor ${index + 1}`} · ${item.areaSqFt ? formatArea(Number(item.areaSqFt)) : formatArea(Math.round(polygonArea(pieces[index] ?? []) * 1e6))}`)}
                  line={line}
                  onAddPoint={(point) => setLine((current) => [...current, point])}
                  onAssign={(index) => setPieceOwner((current) => {
                    const next = [...current];
                    next[index] = ((next[index] ?? 0) + 1) % successors.length;
                    return next;
                  })}
                />
                <div className="row">
                  <button type="button" onClick={finishLine}>Finish line</button>
                  <button type="button" onClick={() => { setLine([]); setPieces([]); }}>Clear line</button>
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
            {(preview?.children ?? space?.children ?? []).map((child: any) => (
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
            <p>Split {space?.code} into {successors.map((item) => item.code).join(", ")} on {formatDate(effectiveDate)}.</p>
            {preview?.blockingConflicts?.map((item: any) => (
              <p key={item.id}>Blocked by agreement {item.code}</p>
            ))}
            <button type="button" onClick={() => setStep(1)}>Back</button>
            <button type="button" onClick={() => setStep(3)}>Confirm</button>
          </div>
        ) : null}
        {step === 3 ? (
          <div className="stack">
            <p>Source: {space?.code} {space?.name}</p>
            <ul>{successors.map((item) => <li key={item.code}>{item.code} {item.name} · {item.areaSqFt || "—"} sq ft</li>)}</ul>
            <p>Effective date: {formatDate(effectiveDate)}</p>
            <p>Reason: {reason || "—"}</p>
            <p>Occupancy resolution: {resolution === "continue" ? "Continue occupancy" : "Keep blocked"}</p>
            <button type="button" onClick={() => setStep(2)}>Back</button>
            <button className="primary" type="button" onClick={async () => {
              try {
                const expected: Record<string, number> = {};
                const history = await api.get<{ versions: Array<{ versionNumber: number }> }>(`/api/v1/spaces/${space.id}/spatial-history`);
                expected[space.id] = history.versions.at(-1)?.versionNumber ?? 1;
                for (const child of preview?.children ?? space?.children ?? []) {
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
