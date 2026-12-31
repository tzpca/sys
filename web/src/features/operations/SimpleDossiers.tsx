import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type AuthUser } from "../../api/client";
import { Breadcrumbs } from "../../components/Breadcrumbs";
import { DossierHeader } from "../../components/DossierHeader";
import { canMutateOps } from "../vault/labels";

export function MaintenanceDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  useEffect(() => { if (id) api.get(`/api/v1/operations/maintenance-schedules/${id}`).then(setData); }, [id]);
  if (!data) return <p>Loading…</p>;
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Operations", to: "/operations?section=maintenance" }, { label: data.title }]} />
      <DossierHeader title={data.title} status={data.state} kpis={[
        { label: "Frequency", value: `${data.frequency} / ${data.interval}` },
        { label: "Next due", value: data.nextDueDate },
        { label: "Priority", value: data.priority },
      ]} />
      <p>{data.instructions ?? "No instructions."}</p>
      {canMutateOps(user.role) && data.state === "active" ? (
        <button type="button" onClick={async () => { await api.patch(`/api/v1/operations/maintenance-schedules/${id}`, { expectedVersion: data.version, state: "paused" }); setData(await api.get(`/api/v1/operations/maintenance-schedules/${id}`)); }}>Pause schedule</button>
      ) : null}
    </section>
  );
}

export function CoiDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  useEffect(() => { if (id) api.get(`/api/v1/operations/coi/${id}`).then(setData); }, [id]);
  if (!data) return <p>Loading…</p>;
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Operations", to: "/operations?section=insurance" }, { label: data.policyNumber }]} />
      <DossierHeader title={data.policyNumber} status={data.status} kpis={[
        { label: "Insurer", value: data.insurer },
        { label: "Effective", value: data.effectiveDate },
        { label: "Expires", value: data.expiryDate },
      ]} />
      <p>Insured party: <Link to={`/parties/${data.insuredPartyId}`}>{data.insuredPartyId}</Link></p>
      {data.vaultDocumentId ? <p><Link to={`/vault/documents/${data.vaultDocumentId}`}>Open certificate document</Link></p> : null}
      {canMutateOps(user.role) && data.status !== "superseded" ? (
        <button type="button" onClick={async () => {
          const expiryDate = window.prompt("Renewal expiry date (YYYY-MM-DD)");
          const effectiveDate = window.prompt("Renewal effective date (YYYY-MM-DD)");
          if (!expiryDate || !effectiveDate) return;
          const renewed = await api.post<any>(`/api/v1/operations/coi/${id}/renew`, { expectedVersion: data.version, effectiveDate, expiryDate });
          window.location.assign(`/operations/coi/${renewed.id}`);
        }}>Record renewal certificate</button>
      ) : null}
    </section>
  );
}
