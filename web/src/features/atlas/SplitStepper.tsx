import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api/client";
import { Drawer } from "../../components/Drawer";
import { Stepper } from "../../components/Stepper";
import { utcToday } from "./atlasState";

export function SplitStepper({
  open, space, onClose,
}: { open: boolean; space: any; onClose: () => void }) {
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [reason, setReason] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(utcToday());
  const [remainder, setRemainder] = useState("0");
  const [successors, setSuccessors] = useState([
    { code: "", name: "", areaSqFt: "" },
    { code: "", name: "", areaSqFt: "" },
  ]);
  const [preview, setPreview] = useState<any>(null);
  const [resolution, setResolution] = useState<"none" | "continue">("none");
  const [error, setError] = useState("");

  useEffect(() => {
    setStep(0);
    setReason("");
    setEffectiveDate(utcToday());
    setRemainder("0");
    setSuccessors([{ code: "", name: "", areaSqFt: "" }, { code: "", name: "", areaSqFt: "" }]);
    setPreview(null);
    setResolution("none");
    setError("");
  }, [space?.id, open]);

  async function loadPreview() {
    const body = {
      successors: successors.map((item) => ({
        code: item.code,
        name: item.name,
        areaSqFt: item.areaSqFt === "" ? null : Number(item.areaSqFt),
      })),
      commonAreaRemainderSqFt: Number(remainder || 0),
      occupancyResolution: resolution,
      effectiveDate,
      reason,
    };
    setPreview(await api.post(`/api/v1/spaces/${space.id}/split/preview`, body));
  }

  return (
    <Drawer title="Split space" open={open} onClose={onClose}>
      <Stepper steps={["Review", "Define", "Review", "Confirm"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <p>{space?.code} {space?.name}</p>
            <button type="button" onClick={async () => { await loadPreview(); setStep(1); }}>Next</button>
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
            <button type="button" onClick={async () => { await loadPreview(); setStep(2); }}>Review</button>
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
            {error ? <p role="alert">{error}</p> : null}
            <button className="primary" type="button" onClick={async () => {
              try {
                const history = await api.get<{ versions: Array<{ versionNumber: number }> }>(`/api/v1/spaces/${space.id}/spatial-history`);
                const version = history.versions.at(-1)?.versionNumber ?? 1;
                const result = await api.postAtlas<{ successors: Array<{ id: string }> }>(`/api/v1/spaces/${space.id}/split`, {
                  successors: successors.map((item) => ({
                    code: item.code, name: item.name, areaSqFt: item.areaSqFt === "" ? null : Number(item.areaSqFt),
                  })),
                  commonAreaRemainderSqFt: Number(remainder || 0),
                  occupancyResolution: resolution,
                  expectedVersions: { [space.id]: version },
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
