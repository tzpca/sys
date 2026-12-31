import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type AuthUser } from "../../api/client";
import { ActivityFeed } from "../../components/ActivityFeed";
import { Breadcrumbs } from "../../components/Breadcrumbs";
import { ActionsMenu } from "../../components/ActionsMenu";
import { DossierHeader } from "../../components/DossierHeader";
import { Drawer } from "../../components/Drawer";
import { Stepper } from "../../components/Stepper";
import { canMutate, formatMoney } from "../../format";
import { AgreementDepositsPanel, AgreementReceivablesPanel } from "../ledger/FinancialPanels";
import { DocumentsPanel } from "../vault/DocumentsPanel";
import { UploadDrawer } from "../vault/UploadDrawer";

export function AgreementDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState("Terms & Clauses");
  const [activity, setActivity] = useState<any[]>([]);
  const [amendOpen, setAmendOpen] = useState(false);
  const [endOpen, setEndOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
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
      <p><Link to={`/assets/atlas?select=agreement:${data.id}`}>View on map</Link></p>
      <DossierHeader title={data.code} status={data.status} kpis={[
        { label: "Current rent", value: formatMoney(version?.baseRentCents, version?.currency) },
        { label: "Deposit", value: formatMoney(version?.depositCents, version?.currency) },
        { label: "Version", value: String(data.currentVersionNumber) },
        { label: "Spaces", value: String(data.spaces?.length ?? 0) },
      ]} actions={mutate && (data.status === "active" || data.status === "draft") ? (
        <ActionsMenu>
          {data.status === "draft" ? (
            <button type="button" onClick={async () => { await api.post(`/api/v1/agreements/${data.id}/activate`, {}); reload(); }}>Activate draft</button>
          ) : null}
          {data.status === "active" ? <button type="button" onClick={() => setAmendOpen(true)}>Renew or Escalate</button> : null}
          {data.status === "active" ? <button type="button" onClick={() => setEndOpen(true)}>End Agreement</button> : null}
        </ActionsMenu>
      ) : null} />
      <div className="tabs">
        {["Terms & Clauses", "Covered Spaces", "Parties", "Amendments", "Receivables", "Deposits", "Documents", "Inspections", "Activity"].map((item) => (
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
        <div className="stack">
          <ul>{data.spaces?.map((space: any) => (
            <li key={space.id}><Link to={`/spaces/${space.id}`}>{space.code} {space.name}</Link> · <Link to={`/assets/${space.assetId}`}>{space.assetName}</Link></li>
          ))}</ul>
          {data.footprints?.map((item: any) => (
            <p key={item.spaceId}>Footprint v{item.versionNumber}{item.note ? ` — ${item.note}` : ""}</p>
          ))}
        </div>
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
      {tab === "Receivables" && id ? <AgreementReceivablesPanel agreementId={id} currency={version?.currency} /> : null}
      {tab === "Deposits" && id ? <AgreementDepositsPanel agreementId={id} /> : null}
      {tab === "Documents" ? <DocumentsPanel documents={data.documents} pendingTriageCount={data.pendingTriageCount} pendingLabel="agreement" role={user.role} onUpload={() => setUploadOpen(true)} /> : null}
      {tab === "Inspections" ? <ul>{data.operations?.inspections?.map((item: any) => <li key={item.id}><Link to={`/operations/inspections/${item.id}`}>{item.type} · {item.status}</Link></li>)}</ul> : null}
      {tab === "Activity" ? <ActivityFeed items={activity} /> : null}
      <UploadDrawer open={uploadOpen} onClose={() => setUploadOpen(false)} defaultEntityId={data.holdingEntityId} suggestedTarget={id ? { targetType: "agreement", targetId: id, label: data.code } : undefined} suggestedLabel={data.code} />
      <AmendDrawer open={amendOpen} agreement={data} onClose={() => { setAmendOpen(false); reload(); }} />
      <EndDrawer open={endOpen} agreement={data} onClose={() => { setEndOpen(false); reload(); }} />
    </section>
  );
}

function AmendDrawer({ open, agreement, onClose }: { open: boolean; agreement: any; onClose: () => void }) {
  const [step, setStep] = useState(0);
  const [rent, setRent] = useState(String(agreement.currentVersion?.baseRentCents ?? 0));
  const [endDate, setEndDate] = useState(agreement.endDate ?? "");
  const [reason, setReason] = useState("Scheduled escalation");
  const [effectiveDate, setEffectiveDate] = useState("");
  const [changeType, setChangeType] = useState("escalation");
  const [escalationType, setEscalationType] = useState(agreement.currentVersion?.escalationType ?? "none");
  useEffect(() => {
    setStep(0);
    setRent(String(agreement.currentVersion?.baseRentCents ?? 0));
    setEndDate(agreement.endDate ?? "");
    setReason("Scheduled escalation");
    setEffectiveDate("");
    setChangeType("escalation");
    setEscalationType(agreement.currentVersion?.escalationType ?? "none");
  }, [agreement?.id, agreement?.currentVersionNumber, open]);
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
            <label>Effective date<input type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} /></label>
            <label>Amendment type
              <select value={changeType} onChange={(e) => setChangeType(e.target.value)}>
                <option value="amendment">amendment</option>
                <option value="escalation">escalation</option>
                <option value="renewal">renewal</option>
              </select>
            </label>
            <label>Escalation
              <select value={escalationType} onChange={(e) => setEscalationType(e.target.value)}>
                {["none", "fixed_amount", "fixed_percent", "cpi"].map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
            <label>Updated rent (cents)<input value={rent} onChange={(e) => setRent(e.target.value)} /></label>
            <label>Renewed end date<input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} /></label>
            <label>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <button type="button" onClick={() => { if (effectiveDate) setStep(2); }}>Review</button>
          </div>
        ) : null}
        {step === 2 ? (
          <div className="stack">
            <p>Before {agreement.currentVersion?.baseRentCents} → after {rent} cents.</p>
            <button className="primary" type="button" onClick={async () => {
              await api.post(`/api/v1/agreements/${agreement.id}/amend`, {
                effectiveDate,
                changeType,
                escalationType,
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

function EndDrawer({ open, agreement, onClose }: { open: boolean; agreement: any; onClose: () => void }) {
  const [step, setStep] = useState(0);
  const [moveOutDate, setMoveOutDate] = useState("");
  const [reason, setReason] = useState("Move-out");
  useEffect(() => {
    setStep(0);
    setMoveOutDate("");
    setReason("Move-out");
  }, [agreement?.id, open]);
  return (
    <Drawer title="End Agreement / Move-Out" open={open} onClose={onClose}>
      <Stepper steps={["Move-out", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Move-out date<input type="date" value={moveOutDate} onChange={(e) => setMoveOutDate(e.target.value)} /></label>
            <label>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <button type="button" onClick={() => setStep(1)}>Review</button>
          </div>
        ) : null}
        {step === 1 ? (
          <div className="stack">
            <p>Terminate on {moveOutDate}? These spaces are released unless another active agreement covers them:</p>
            <ul>{agreement.spaces?.map((space: any) => <li key={space.id}>{space.code} {space.name}</li>)}</ul>
            <button className="primary" type="button" onClick={async () => {
              await api.post(`/api/v1/agreements/${agreement.id}/terminate`, { moveOutDate, reason });
              onClose();
            }}>Confirm Termination</button>
          </div>
        ) : null}
      </Stepper>
    </Drawer>
  );
}
