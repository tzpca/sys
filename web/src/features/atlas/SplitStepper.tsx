import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api/client";
import { Drawer } from "../../components/Drawer";
import { Stepper } from "../../components/Stepper";
import { utcToday } from "./atlasState";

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
    if (open && space?.id) {
      api.post(`/api/v1/spaces/${space.id}/split/preview`, { effectiveDate: utcToday() })
        .then(setPreview)
        .catch((err) => setError(err instanceof Error ? err.message : "Unable to preview split"));
    }
  }, [space?.id, open]);

  function successorPayload() {
    return successors.map((item, index) => ({
      code: item.code,
      name: item.name,
      areaSqFt: item.areaSqFt === "" ? null : Number(item.areaSqFt),
      geometry: drawnSuccessors?.[index]?.geometry,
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

  return (
    <Drawer title="Split space" open={open} onClose={onClose}>
      <Stepper steps={["Review", "Define", "Review", "Confirm"]} current={step}>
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
            <button type="button" onClick={async () => {
              try {
                if (successors.some((item) => !item.code.trim() || !item.name.trim())) {
                  setError("Each successor needs a code and name");
                  return;
                }
                await loadPreview();
                setError("");
                setStep(2);
              } catch (err) {
                setError(err instanceof Error ? err.message : "Unable to preview split");
              }
            }}>Review</button>
          </div>
        ) : null}
        {step === 2 ? (
          <div className="stack">
            <p>Split {space?.code} into {successors.map((item) => item.code).join(", ")} on {effectiveDate}.</p>
            {preview?.blockingConflicts?.map((item: any) => (
              <p key={item.id}>Blocked by agreement {item.code}</p>
            ))}
            <button type="button" onClick={() => setStep(3)}>Confirm</button>
          </div>
        ) : null}
        {step === 3 ? (
          <div className="stack">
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
            }}>Save</button>
          </div>
        ) : null}
      </Stepper>
    </Drawer>
  );
}
