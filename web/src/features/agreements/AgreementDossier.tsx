import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type AuthUser } from "../../api/client";
import { ActivityFeed } from "../../components/ActivityFeed";
import { Breadcrumbs } from "../../components/Breadcrumbs";
import { DossierHeader } from "../../components/DossierHeader";
import { Drawer } from "../../components/Drawer";
import { Stepper } from "../../components/Stepper";
import { canMutate, formatMoney } from "../../format";

export function AgreementDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState("Terms & Clauses");
  const [activity, setActivity] = useState<any[]>([]);
  const [amendOpen, setAmendOpen] = useState(false);
  const [endOpen, setEndOpen] = useState(false);
  const mutate = canMutate(user.role);

  async function reload() {
    if (!id) return;
    setData(await api.get(`/api/v1/agreements/${id}`));
    const feed = await api.get<{ items: any[] }>(`/api/v1/activity?targetType=agreement&targetId=${id}&agreementId=${id}`);
    setActivity(feed.items);
  }

  useEffect(() => { reload().catch(() => undefined); }, [id]);
  if (!data) return <p>Loading…</p>;
  const version = data.currentVersion;
  return (
    <section className="stack">
      <Breadcrumbs items={[
        { label: "Agreements", to: "/agreements" },
        { label: data.code },
      ]} />
      <DossierHeader title={data.code} status={data.status} kpis={[
        { label: "Current rent", value: formatMoney(version?.baseRentCents, version?.currency) },
        { label: "Deposit", value: formatMoney(version?.depositCents, version?.currency) },
        { label: "Version", value: String(data.currentVersionNumber) },
        { label: "Spaces", value: String(data.spaces?.length ?? 0) },
      ]} actions={mutate && data.status === "active" ? (
        <div className="row">
          <button type="button" onClick={() => setAmendOpen(true)}>Renew or Escalate</button>
          <button type="button" onClick={() => setEndOpen(true)}>End Agreement</button>
        </div>
      ) : null} />
      <div className="tabs">
        {["Terms & Clauses", "Covered Spaces", "Parties", "Amendments", "Activity"].map((item) => (
          <button key={item} type="button" className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item}</button>
        ))}
      </div>
      {tab === "Terms & Clauses" ? (
        <div className="stack">
          <p>Term: {data.startDate} to {data.endDate ?? "open"}</p>
          <p>Current rent: {formatMoney(version?.baseRentCents, version?.currency)}</p>
          <p>Deposit: {formatMoney(version?.depositCents, version?.currency)}</p>
          <p>Escalation: {version?.escalationType ?? "none"}</p>
          <p>NNN/CAM clauses: {version?.nnnCamClauses ? JSON.stringify(version.nnnCamClauses) : "None recorded"}</p>
          <p>Notes: {version?.notes ?? "No notes"}</p>
        </div>
      ) : null}
      {tab === "Covered Spaces" ? (
        <ul>{data.spaces?.map((space: any) => (
          <li key={space.id}><Link to={`/spaces/${space.id}`}>{space.code} {space.name}</Link> · <Link to={`/assets/${space.assetId}`}>{space.assetName}</Link></li>
        ))}</ul>
      ) : null}
      {tab === "Parties" ? (
        <ul>{data.parties?.map((party: any) => (
          <li key={`${party.id}-${party.role}`}><Link to={`/parties/${party.id}`}>{party.displayName}</Link> ({party.role})</li>
        ))}</ul>
      ) : null}
      {tab === "Amendments" ? (
        <ol>{data.versions?.map((item: any) => (
          <li key={item.id}>v{item.versionNumber} {item.changeType} · {formatMoney(item.baseRentCents, item.currency)} · {item.effectiveDate}</li>
        ))}</ol>
      ) : null}
      {tab === "Activity" ? <ActivityFeed items={activity} /> : null}
      <AmendDrawer open={amendOpen} agreement={data} onClose={() => { setAmendOpen(false); reload(); }} />
      <EndDrawer open={endOpen} agreementId={data.id} onClose={() => { setEndOpen(false); reload(); }} />
    </section>
  );
}

function AmendDrawer({ open, agreement, onClose }: { open: boolean; agreement: any; onClose: () => void }) {
  const [step, setStep] = useState(0);
  const [rent, setRent] = useState(String(agreement.currentVersion?.baseRentCents ?? 0));
  const [endDate, setEndDate] = useState(agreement.endDate ?? "");
  const [reason, setReason] = useState("Scheduled escalation");
  return (
    <Drawer title="Renew or Escalate" open={open} onClose={onClose}>
      <Stepper steps={["Current terms", "New terms", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <p>Current rent {agreement.currentVersion?.baseRentCents} cents, ends {agreement.endDate ?? "open"}.</p>
            <button type="button" onClick={() => setStep(1)}>Next</button>
          </div>
        ) : null}
        {step === 1 ? (
          <div className="stack">
            <label>Updated rent (cents)<input value={rent} onChange={(e) => setRent(e.target.value)} /></label>
            <label>Renewed end date<input value={endDate} onChange={(e) => setEndDate(e.target.value)} /></label>
            <label>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <button type="button" onClick={() => setStep(2)}>Review</button>
          </div>
        ) : null}
        {step === 2 ? (
          <div className="stack">
            <p>Before {agreement.currentVersion?.baseRentCents} → after {rent} cents.</p>
            <button className="primary" type="button" onClick={async () => {
              await api.post(`/api/v1/agreements/${agreement.id}/amend`, {
                effectiveDate: new Date().toISOString().slice(0, 10),
                changeType: "escalation",
                baseRentCents: Number(rent),
                endDate: endDate || null,
                reason,
              });
              onClose();
            }}>Confirm Amendment</button>
          </div>
        ) : null}
      </Stepper>
    </Drawer>
  );
}

function EndDrawer({ open, agreementId, onClose }: { open: boolean; agreementId: string; onClose: () => void }) {
  const [step, setStep] = useState(0);
  const [moveOutDate, setMoveOutDate] = useState("2026-06-30");
  const [reason, setReason] = useState("Move-out");
  return (
    <Drawer title="End Agreement / Move-Out" open={open} onClose={onClose}>
      <Stepper steps={["Move-out", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Move-out date<input value={moveOutDate} onChange={(e) => setMoveOutDate(e.target.value)} /></label>
            <label>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <button type="button" onClick={() => setStep(1)}>Review</button>
          </div>
        ) : null}
        {step === 1 ? (
          <div className="stack">
            <p>Terminate on {moveOutDate}? Covered spaces become vacant unless another active agreement covers them.</p>
            <button className="primary" type="button" onClick={async () => {
              await api.post(`/api/v1/agreements/${agreementId}/terminate`, { moveOutDate, reason });
              onClose();
            }}>Confirm Termination</button>
          </div>
        ) : null}
      </Stepper>
    </Drawer>
  );
}
