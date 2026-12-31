import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, type AuthUser } from "../../api/client";
import { Breadcrumbs } from "../../components/Breadcrumbs";
import { ConfirmDrawer } from "../../components/ConfirmDrawer";
import { DossierHeader } from "../../components/DossierHeader";
import { canMutateOps } from "../vault/labels";
import { ActionsMenu } from "../../components/ActionsMenu";
import { formatDate, formatFrequency, formatMoney, labelFor } from "../../format";

export function MaintenanceDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const [pauseOpen, setPauseOpen] = useState(false);
  useEffect(() => { if (id) api.get(`/api/v1/operations/maintenance-schedules/${id}`).then(setData); }, [id]);
  if (!data) return <p>Loading…</p>;
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Operations", to: "/operations?section=maintenance" }, { label: data.title }]} />
      <DossierHeader title={data.title} status={data.state} kpis={[
        { label: "Frequency", value: formatFrequency(data.frequency, Number(data.interval ?? 1)) },
        { label: "Next due", value: formatDate(data.nextDueDate) },
        { label: "Priority", value: labelFor(data.priority) },
      ]} actions={canMutateOps(user.role) && data.state === "active" ? (
        <ActionsMenu>
          <button type="button" onClick={() => setPauseOpen(true)}>Pause schedule</button>
        </ActionsMenu>
      ) : null} />
      <p>{data.instructions ?? "No instructions."}</p>
      <ConfirmDrawer
        title="Pause schedule"
        open={pauseOpen}
        onClose={() => setPauseOpen(false)}
        summary={`Pause ${data.title}. Existing work orders stay in place.`}
        confirmLabel="Pause schedule"
        onConfirm={async () => {
          await api.patch(`/api/v1/operations/maintenance-schedules/${id}`, { expectedVersion: data.version, state: "paused" });
          setData(await api.get(`/api/v1/operations/maintenance-schedules/${id}`));
        }}
      />
    </section>
  );
}

export function CoiDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<any>(null);
  const [renewOpen, setRenewOpen] = useState(false);
  const [effectiveDate, setEffectiveDate] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  useEffect(() => { if (id) api.get(`/api/v1/operations/coi/${id}`).then(setData); }, [id]);
  if (!data) return <p>Loading…</p>;
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Operations", to: "/operations?section=insurance" }, { label: data.policyNumber }]} />
      <DossierHeader title={data.policyNumber} status={data.status} kpis={[
        { label: "Insurer", value: data.insurer },
        { label: "Effective", value: formatDate(data.effectiveDate) },
        { label: "Expires", value: formatDate(data.expiryDate) },
      ]} actions={canMutateOps(user.role) && data.status !== "superseded" ? (
        <ActionsMenu>
          <button type="button" onClick={() => setRenewOpen(true)}>Record renewal certificate</button>
        </ActionsMenu>
      ) : null} />
      <p>Insured party: <Link to={`/parties/${data.insuredPartyId}`}>{data.insuredPartyName ?? data.insuredParty?.displayName ?? "Unavailable record"}</Link></p>
      {data.vaultDocumentId ? <p><Link to={`/vault/documents/${data.vaultDocumentId}`}>Open certificate document</Link></p> : null}
      <ConfirmDrawer
        title="Record renewal certificate"
        open={renewOpen}
        onClose={() => setRenewOpen(false)}
        summary={`Renew ${data.policyNumber} from ${effectiveDate} to ${expiryDate}.`}
        confirmLabel="Record renewal certificate"
        onConfirm={async () => {
          const renewed = await api.post<any>(`/api/v1/operations/coi/${id}/renew`, {
            expectedVersion: data.version,
            effectiveDate,
            expiryDate,
          });
          navigate(`/operations/coi/${renewed.id}`);
        }}
      >
        <label>Effective date<input type="date" value={effectiveDate} onChange={(event) => setEffectiveDate(event.target.value)} /></label>
        <label>Expiry date<input type="date" value={expiryDate} onChange={(event) => setExpiryDate(event.target.value)} /></label>
      </ConfirmDrawer>
    </section>
  );
}
