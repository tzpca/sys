import { useEffect, useState } from "react";
import { api, type Page } from "../../api/client";
import { Drawer } from "../../components/Drawer";
import { Stepper } from "../../components/Stepper";

export function AgreementStepper({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [step, setStep] = useState(0);
  const [entities, setEntities] = useState<Array<{ id: string; legalName: string }>>([]);
  const [spaces, setSpaces] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [parties, setParties] = useState<Array<{ id: string; displayName: string }>>([]);
  const [holdingEntityId, setHoldingEntityId] = useState("");
  const [spaceId, setSpaceId] = useState("");
  const [partyId, setPartyId] = useState("");
  const [startDate, setStartDate] = useState("2026-01-01");
  const [endDate, setEndDate] = useState("2026-12-31");
  const [baseRentCents, setBaseRentCents] = useState("100000");
  const [depositCents, setDepositCents] = useState("100000");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    api.get<Page<{ id: string; legalName: string }>>("/api/v1/entities?limit=200").then((page) => setEntities(page.items));
    api.get<Page<{ id: string; code: string; name: string }>>("/api/v1/spaces?limit=200").then((page) => setSpaces(page.items));
    api.get<Page<{ id: string; displayName: string }>>("/api/v1/parties?limit=200").then((page) => setParties(page.items));
  }, [open]);

  async function save(activate: boolean) {
    setError("");
    try {
      await api.post("/api/v1/agreements", {
        holdingEntityId,
        spaceIds: [spaceId],
        parties: [{ partyId, role: "occupant" }],
        startDate,
        endDate,
        baseRentCents: Number(baseRentCents),
        depositCents: Number(depositCents),
        currency: "CAD",
        escalationType: "none",
        activate,
      });
      onClose();
      setStep(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save agreement");
    }
  }

  return (
    <Drawer title="Create Agreement / Move-In" open={open} onClose={onClose}>
      <Stepper steps={["Spaces", "Parties", "Terms", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Holding Entity
              <select value={holdingEntityId} onChange={(e) => setHoldingEntityId(e.target.value)}>
                <option value="">Select</option>
                {entities.map((entity) => <option key={entity.id} value={entity.id}>{entity.legalName}</option>)}
              </select>
            </label>
            <label>Space
              <select value={spaceId} onChange={(e) => setSpaceId(e.target.value)}>
                <option value="">Select</option>
                {spaces.map((space) => <option key={space.id} value={space.id}>{space.code} {space.name}</option>)}
              </select>
            </label>
            <button type="button" onClick={() => setStep(1)}>Next</button>
          </div>
        ) : null}
        {step === 1 ? (
          <div className="stack">
            <label>Occupant party
              <select value={partyId} onChange={(e) => setPartyId(e.target.value)}>
                <option value="">Select</option>
                {parties.map((party) => <option key={party.id} value={party.id}>{party.displayName}</option>)}
              </select>
            </label>
            <button type="button" onClick={() => setStep(2)}>Next</button>
          </div>
        ) : null}
        {step === 2 ? (
          <div className="stack">
            <label>Start date<input value={startDate} onChange={(e) => setStartDate(e.target.value)} /></label>
            <label>End date<input value={endDate} onChange={(e) => setEndDate(e.target.value)} /></label>
            <label>Base rent (cents)<input value={baseRentCents} onChange={(e) => setBaseRentCents(e.target.value)} /></label>
            <label>Deposit (cents)<input value={depositCents} onChange={(e) => setDepositCents(e.target.value)} /></label>
            <button type="button" onClick={() => setStep(3)}>Review</button>
          </div>
        ) : null}
        {step === 3 ? (
          <div className="stack">
            <p>Activate agreement for space {spaceId} with party {partyId} at {baseRentCents} cents?</p>
            {error ? <p role="alert">{error}</p> : null}
            <button type="button" onClick={() => save(false)}>Save as Draft</button>
            <button className="primary" type="button" onClick={() => save(true)}>Activate</button>
          </div>
        ) : null}
      </Stepper>
    </Drawer>
  );
}
