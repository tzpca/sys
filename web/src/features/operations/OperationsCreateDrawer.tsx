import { useEffect, useState } from "react";
import { api, type AuthUser, type Page } from "../../api/client";
import { Drawer } from "../../components/Drawer";
import { formatDate } from "../../format";

export function OperationsCreateDrawer({
  user,
  kind,
  open,
  assets,
  agreements,
  parties,
  onClose,
  onSaved,
}: {
  user: AuthUser;
  kind: "work-order" | "schedule" | "inspection" | "coi";
  open: boolean;
  assets: any[];
  agreements: any[];
  parties: any[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const [form, setForm] = useState<Record<string, string>>({});
  const [inspections, setInspections] = useState<any[]>([]);
  const title = kind === "schedule" ? "Create schedule" : kind === "inspection" ? "Schedule inspection" : kind === "coi" ? "Add insurance certificate" : "Create work order";

  useEffect(() => {
    if (!open) return;
    setForm({});
    setInspections([]);
  }, [open, kind]);

  useEffect(() => {
    if (!open || kind !== "inspection" || !form.agreementId) {
      setInspections([]);
      return;
    }
    api.get<Page<any>>(`/api/v1/operations/inspections?agreementId=${form.agreementId}&limit=50`)
      .then((page) => setInspections(page.items.filter((item) => item.type === "move_in")))
      .catch(() => setInspections([]));
  }, [open, kind, form.agreementId]);

  return (
    <Drawer title={title} open={open} onClose={onClose}>
      <div className="stack">
        {kind === "work-order" ? (
          <>
            <label>Asset<select value={form.assetId ?? ""} onChange={(event) => setForm({ ...form, assetId: event.target.value, holdingEntityId: assets.find((asset) => asset.id === event.target.value)?.holdingEntityId ?? "" })}>
              <option value="">Select asset</option>
              {assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
            </select></label>
            <label>Title<input value={form.title ?? ""} onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
            <label>Priority
              <select value={form.priority ?? "normal"} onChange={(event) => setForm({ ...form, priority: event.target.value })}>
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </label>
            <label>Vendor
              <select value={form.vendorPartyId ?? ""} onChange={(event) => setForm({ ...form, vendorPartyId: event.target.value })}>
                <option value="">Unassigned</option>
                {parties.map((party) => <option key={party.id} value={party.id}>{party.displayName}</option>)}
              </select>
            </label>
            <label className="row"><input type="checkbox" checked={form.assignToMe === "1"} onChange={(event) => setForm({ ...form, assignToMe: event.target.checked ? "1" : "" })} /> Assign to me</label>
            <button type="button" className="primary" onClick={async () => {
              await api.post("/api/v1/operations/work-orders", {
                holdingEntityId: form.holdingEntityId,
                assetId: form.assetId,
                title: form.title,
                priority: form.priority ?? "normal",
                vendorPartyId: form.vendorPartyId || undefined,
                assigneeUserId: form.assignToMe === "1" ? user.id : undefined,
              });
              onClose();
              await onSaved();
            }}>Save</button>
          </>
        ) : null}
        {kind === "schedule" ? (
          <>
            <label>Asset<select value={form.assetId ?? ""} onChange={(event) => setForm({ ...form, assetId: event.target.value, holdingEntityId: assets.find((asset) => asset.id === event.target.value)?.holdingEntityId ?? "" })}>
              <option value="">Select asset</option>
              {assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
            </select></label>
            <label>Title<input value={form.title ?? ""} onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
            <label>Start date<input value={form.startDate ?? ""} onChange={(event) => setForm({ ...form, startDate: event.target.value })} /></label>
            <label>Frequency
              <select value={form.frequency ?? "monthly"} onChange={(event) => setForm({ ...form, frequency: event.target.value })}>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="yearly">Yearly</option>
              </select>
            </label>
            <label>Interval<input value={form.interval ?? "1"} onChange={(event) => setForm({ ...form, interval: event.target.value })} /></label>
            <label>Priority
              <select value={form.priority ?? "normal"} onChange={(event) => setForm({ ...form, priority: event.target.value })}>
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </label>
            <button type="button" className="primary" onClick={async () => {
              await api.post("/api/v1/operations/maintenance-schedules", {
                holdingEntityId: form.holdingEntityId,
                assetId: form.assetId,
                title: form.title,
                startDate: form.startDate,
                frequency: form.frequency ?? "monthly",
                interval: Number(form.interval ?? 1),
                priority: form.priority ?? "normal",
              });
              onClose();
              await onSaved();
            }}>Save</button>
          </>
        ) : null}
        {kind === "inspection" ? (
          <>
            <label>Agreement<select value={form.agreementId ?? ""} onChange={(event) => setForm({ ...form, agreementId: event.target.value, compareToInspectionId: "" })}>
              <option value="">Select agreement</option>
              {agreements.map((item) => <option key={item.id} value={item.id}>{item.code}</option>)}
            </select></label>
            <label>Type<select value={form.type ?? "move_in"} onChange={(event) => setForm({ ...form, type: event.target.value })}>
              <option value="move_in">Move-in</option>
              <option value="move_out">Move-out</option>
              <option value="routine">Routine</option>
            </select></label>
            {(form.type ?? "move_in") === "move_out" ? (
              <label>Compare to move-in inspection
                <select value={form.compareToInspectionId ?? ""} onChange={(event) => setForm({ ...form, compareToInspectionId: event.target.value })}>
                  <option value="">Select move-in inspection</option>
                  {inspections.map((item) => <option key={item.id} value={item.id}>{formatDate(item.scheduledDate)} · Move-in inspection</option>)}
                </select>
              </label>
            ) : null}
            <button type="button" className="primary" onClick={async () => {
              const agreement = agreements.find((item) => item.id === form.agreementId);
              const spaceIds = agreement?.spaces?.map((space: any) => space.id) ?? [];
              await api.post("/api/v1/operations/inspections", {
                agreementId: form.agreementId,
                type: form.type ?? "move_in",
                spaceIds,
                compareToInspectionId: (form.type ?? "move_in") === "move_out" ? (form.compareToInspectionId || undefined) : undefined,
              });
              onClose();
              await onSaved();
            }}>Save</button>
          </>
        ) : null}
        {kind === "coi" ? (
          <>
            <label>Insured party<select value={form.partyId ?? ""} onChange={(event) => setForm({ ...form, partyId: event.target.value })}>
              <option value="">Select party</option>
              {parties.map((item) => <option key={item.id} value={item.id}>{item.displayName}</option>)}
            </select></label>
            <label>Holding Entity ID<input value={form.holdingEntityId ?? assets[0]?.holdingEntityId ?? ""} onChange={(event) => setForm({ ...form, holdingEntityId: event.target.value })} /></label>
            <label>Insurer<input value={form.insurer ?? ""} onChange={(event) => setForm({ ...form, insurer: event.target.value })} /></label>
            <label>Policy number<input value={form.policyNumber ?? ""} onChange={(event) => setForm({ ...form, policyNumber: event.target.value })} /></label>
            <label>Effective date<input value={form.effectiveDate ?? ""} onChange={(event) => setForm({ ...form, effectiveDate: event.target.value })} /></label>
            <label>Expiry date<input value={form.expiryDate ?? ""} onChange={(event) => setForm({ ...form, expiryDate: event.target.value })} /></label>
            <button type="button" className="primary" onClick={async () => {
              await api.post("/api/v1/operations/coi", {
                holdingEntityId: form.holdingEntityId || assets[0]?.holdingEntityId,
                insuredPartyId: form.partyId,
                insurer: form.insurer,
                policyNumber: form.policyNumber,
                effectiveDate: form.effectiveDate,
                expiryDate: form.expiryDate,
              });
              onClose();
              await onSaved();
            }}>Save</button>
          </>
        ) : null}
      </div>
    </Drawer>
  );
}
