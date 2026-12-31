import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api/client";
import { Drawer } from "../../components/Drawer";
import { Stepper } from "../../components/Stepper";
import { formatDate } from "../../format";
import { utcToday } from "./atlasState";

export function MergeStepper({
  open, space, siblings, onClose,
}: { open: boolean; space: any; siblings: any[]; onClose: () => void }) {
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [otherId, setOtherId] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [area, setArea] = useState("");
  const [reason, setReason] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(utcToday());
  const [preview, setPreview] = useState<any>(null);
  const [resolution, setResolution] = useState<"none" | "continue">("none");
  const [error, setError] = useState("");

  const siblingOptions = siblings.filter((item) =>
    item.id !== space?.id &&
    item.assetId === space?.assetId &&
    (item.parentSpaceId ?? null) === (space?.parentSpaceId ?? null) &&
    item.status !== "retired",
  );

  useEffect(() => {
    setStep(0);
    setOtherId("");
    setCode("");
    setName("");
    setArea("");
    setReason("");
    setEffectiveDate(utcToday());
    setPreview(null);
    setResolution("none");
    setError("");
  }, [space?.id, open]);

  const sourceIds = [space?.id, otherId].filter(Boolean);

  return (
    <Drawer title="Merge spaces" open={open} onClose={onClose}>
      <Stepper steps={["Review", "Define", "Review", "Confirm"]} current={step}>
        {step > 0 ? <button type="button" onClick={() => setStep(step - 1)}>Back</button> : null}
        {error ? <p role="alert">{error}</p> : null}
        {step === 0 ? (
          <div className="stack">
            <p>Merge {space?.code} with a sibling space.</p>
            <label>Sibling
              <select value={otherId} onChange={(e) => setOtherId(e.target.value)}>
                <option value="">Select</option>
                {siblingOptions.map((item) => (
                  <option key={item.id} value={item.id}>{item.code} {item.name}</option>
                ))}
              </select>
            </label>
            <button type="button" onClick={() => {
              if (!otherId) { setError("Select a sibling space"); return; }
              setError("");
              setStep(1);
            }}>Next</button>
          </div>
        ) : null}
        {step === 1 ? (
          <div className="stack">
            <label>Merged code<input value={code} onChange={(e) => setCode(e.target.value)} /></label>
            <label>Merged name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label>Area (sq ft)<input value={area} onChange={(e) => setArea(e.target.value)} /></label>
            <label>Effective date<input type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} /></label>
            <label>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <button type="button" onClick={async () => {
              try {
                setPreview(await api.post("/api/v1/spaces/merge/preview", {
                  sourceSpaceIds: sourceIds,
                  successor: { code, name, areaSqFt: area === "" ? null : Number(area) },
                  occupancyResolution: resolution,
                  effectiveDate,
                  reason,
                }));
                setError("");
                setStep(2);
              } catch (err) {
                setError(err instanceof Error ? err.message : "Unable to preview merge");
              }
            }}>Review</button>
          </div>
        ) : null}
        {step === 2 ? (
          <div className="stack">
            <p>Merge into {code} {name} on {formatDate(effectiveDate)}.</p>
            {preview?.blockingConflicts?.map((item: any) => (
              <p key={item.id}>Occupancy conflict: <a href={`/agreements/${item.id}`}>{item.code}</a></p>
            ))}
            {preview?.continuityAvailable ? (
              <label>Occupancy
                <select value={resolution} onChange={(e) => setResolution(e.target.value as "none" | "continue")}>
                  <option value="none">Keep blocked</option>
                  <option value="continue">Continue occupancy</option>
                </select>
              </label>
            ) : null}
            <button type="button" onClick={() => setStep(3)}>Confirm</button>
          </div>
        ) : null}
        {step === 3 ? (
          <div className="stack">
            <button className="primary" type="button" onClick={async () => {
              try {
                const expected: Record<string, number> = {};
                for (const id of sourceIds) {
                  const history = await api.get<{ versions: Array<{ versionNumber: number }> }>(`/api/v1/spaces/${id}/spatial-history`);
                  expected[id] = history.versions.at(-1)?.versionNumber ?? 1;
                  const spaceDetail = await api.get<{ children?: Array<{ id: string }> }>(`/api/v1/spaces/${id}`);
                  for (const child of spaceDetail.children ?? []) {
                    const childHistory = await api.get<{ versions: Array<{ versionNumber: number }> }>(`/api/v1/spaces/${child.id}/spatial-history`);
                    expected[child.id] = childHistory.versions.at(-1)?.versionNumber ?? 1;
                  }
                }
                const result = await api.postAtlas<{ successor: { id: string } }>("/api/v1/spaces/merge", {
                  sourceSpaceIds: sourceIds,
                  successor: { code, name, areaSqFt: area === "" ? null : Number(area) },
                  occupancyResolution: resolution,
                  expectedVersions: expected,
                  effectiveDate,
                  reason,
                });
                onClose();
                navigate(`/spaces/${result.successor.id}`);
              } catch (err) {
                setError(err instanceof Error ? err.message : "Unable to merge");
              }
            }}>Save</button>
          </div>
        ) : null}
      </Stepper>
    </Drawer>
  );
}
