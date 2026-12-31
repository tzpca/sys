import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, type Page } from "../../api/client";
import { formatMoney, inputToCents, labelFor, tryParseCents } from "../../format";
import { MoneyField } from "../../components/MoneyField";
import { Drawer } from "../../components/Drawer";
import { Stepper } from "../../components/Stepper";

interface SpaceRow { spaceId: string; spaceCode: string; spaceName: string; occupancy: string; holdingEntityId: string }
interface PartyRow { id: string; displayName: string }

export function AgreementStepper({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [entities, setEntities] = useState<Array<{ id: string; legalName: string }>>([]);
  const [spaces, setSpaces] = useState<SpaceRow[]>([]);
  const [parties, setParties] = useState<PartyRow[]>([]);
  const [holdingEntityId, setHoldingEntityId] = useState("");
  const [spaceIds, setSpaceIds] = useState<string[]>([]);
  const [partyRoles, setPartyRoles] = useState<Array<{ partyId: string; role: string }>>([]);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [baseRentCents, setBaseRentCents] = useState("1000.00");
  const [depositCents, setDepositCents] = useState("1000.00");
  const [escalationType, setEscalationType] = useState("none");
  const [nnnCam, setNnnCam] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    api.get<Page<{ id: string; legalName: string }>>("/api/v1/entities?limit=200").then((page) => setEntities(page.items));
    api.get<Page<PartyRow>>("/api/v1/parties?limit=200").then((page) => setParties(page.items));
  }, [open]);

  useEffect(() => {
    if (!holdingEntityId) {
      setSpaces([]);
      return;
    }
    api.get<Page<SpaceRow>>(`/api/v1/rent-roll?entityId=${holdingEntityId}&limit=200`).then((page) => setSpaces(page.items));
  }, [holdingEntityId]);

  function toggleSpace(id: string) {
    setSpaceIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  async function save(activate: boolean) {
    setError("");
    try {
      const created = await api.post<{ id: string }>("/api/v1/agreements", {
        holdingEntityId,
        spaceIds,
        parties: partyRoles,
        startDate,
        endDate: endDate || null,
        baseRentCents: inputToCents(baseRentCents),
        depositCents: inputToCents(depositCents),
        currency: "CAD",
        escalationType,
        nnnCamClauses: nnnCam ? { notes: nnnCam } : null,
        activate,
      });
      onClose();
      setStep(0);
      navigate(`/agreements/${created.id}`);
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
            {spaces.map((space) => (
              <label key={space.spaceId}>
                <input type="checkbox" checked={spaceIds.includes(space.spaceId)} onChange={() => toggleSpace(space.spaceId)} />
                {space.spaceCode} {space.spaceName} · {space.occupancy === "occupied" ? "Occupied" : "Available"}
              </label>
            ))}
            <button type="button" onClick={() => { if (holdingEntityId && spaceIds.length) setStep(1); }}>Next</button>
          </div>
        ) : null}
        {step === 1 ? (
          <div className="stack">
            {parties.map((party) => (
              <label key={party.id}>
                {party.displayName}
                <select
                  value={partyRoles.find((item) => item.partyId === party.id)?.role ?? ""}
                  onChange={(e) => {
                    const role = e.target.value;
                    setPartyRoles((current) => {
                      const rest = current.filter((item) => item.partyId !== party.id);
                      return role ? [...rest, { partyId: party.id, role }] : rest;
                    });
                  }}
                >
                  <option value="">Not attached</option>
                  <option value="occupant">occupant</option>
                  <option value="guarantor">guarantor</option>
                  <option value="co_tenant">co_tenant</option>
                  <option value="landlord_rep">landlord_rep</option>
                </select>
              </label>
            ))}
            <button type="button" onClick={() => { if (partyRoles.length) setStep(2); }}>Next</button>
          </div>
        ) : null}
        {step === 2 ? (
          <div className="stack">
            <label>Start date<input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></label>
            <label>End date<input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} /></label>
            <MoneyField label="Base rent" value={baseRentCents} onChange={setBaseRentCents} required />
            <MoneyField label="Deposit" value={depositCents} onChange={setDepositCents} required />
            <label>Escalation
              <select value={escalationType} onChange={(e) => setEscalationType(e.target.value)}>
                {["none", "fixed_amount", "fixed_percent", "cpi"].map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
            <label>NNN/CAM clauses<input value={nnnCam} onChange={(e) => setNnnCam(e.target.value)} /></label>
            <button type="button" onClick={() => { if (startDate) setStep(3); }}>Review</button>
          </div>
        ) : null}
        {step === 3 ? (
          <div className="stack">
            <p>Spaces: {spaces.filter((space) => spaceIds.includes(space.spaceId)).map((space) => `${space.spaceCode} ${space.spaceName}`).join(", ") || "none"} · Parties: {partyRoles.length} · Rent {formatMoney(tryParseCents(baseRentCents))} · Escalation {labelFor(escalationType)}</p>
            {error ? <p role="alert">{error}</p> : null}
            <button type="button" onClick={() => save(false)}>Save as Draft</button>
            <button className="primary" type="button" onClick={() => save(true)}>Activate</button>
          </div>
        ) : null}
      </Stepper>
    </Drawer>
  );
}
