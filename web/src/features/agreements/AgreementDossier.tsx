import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type AuthUser } from "../../api/client";
import { ActivityFeed } from "../../components/ActivityFeed";
import { Breadcrumbs } from "../../components/Breadcrumbs";
import { ActionsMenu } from "../../components/ActionsMenu";
import { DossierHeader } from "../../components/DossierHeader";
import { Drawer } from "../../components/Drawer";
import { Stepper } from "../../components/Stepper";
import { canMutate, formatClauses, formatDate, formatEscalation, formatMoney, labelFor } from "../../format";
import { MoneyField, moneyCentsOrThrow } from "../../components/MoneyField";
import { centsToInput } from "../../format";
import { EmptyState, ErrorState, LoadingState } from "../../components/LoadState";
import { AgreementDepositsPanel, AgreementReceivablesPanel } from "../ledger/FinancialPanels";
import { DocumentsPanel } from "../vault/DocumentsPanel";
import { UploadDrawer } from "../vault/UploadDrawer";

export function AgreementDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState("Overview");
  const [summary, setSummary] = useState<any>(null);
  const [summaryError, setSummaryError] = useState(false);
  const [activity, setActivity] = useState<any[]>([]);
  const [amendOpen, setAmendOpen] = useState(false);
  const [endOpen, setEndOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const mutate = canMutate(user.role);

  async function reload() {
    if (!id) return;
    setData(await api.get(`/api/v1/agreements/${id}`));
    try {
      setSummary(await api.get(`/api/v1/agreements/${id}/summary`));
      setSummaryError(false);
    } catch {
      setSummaryError(true);
    }
    const feed = await api.get<{ items: any[] }>(`/api/v1/activity?targetType=agreement&targetId=${id}&agreementId=${id}`);
    setActivity(feed.items);
  }

  useEffect(() => { reload().catch(() => undefined); }, [id]);
  if (!data) return <LoadingState />;
  const version = data.currentVersion;
  return (
    <section className="stack">
      <Breadcrumbs items={[
        { label: "Agreements", to: "/agreements" },
        { label: data.code },
      ]} />
      <DossierHeader title={data.code} status={data.status} mapAction={<Link className="button" to={`/assets/atlas?select=agreement:${data.id}`}>View on map</Link>} kpis={[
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
        {["Overview", "Terms & Clauses", "Covered Spaces", "Parties", "Amendments", "Receivables", "Deposits", "Documents", "Inspections", "Activity"].map((item) => (
          <button key={item} type="button" className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item}</button>
        ))}
      </div>
      {tab === "Overview" ? (
        <div className="stack">
          {summaryError ? <ErrorState section="overview" onRetry={() => void reload()} /> : null}
          <p>Parties: {(summary?.parties ?? data.parties ?? []).map((party: any) => <span key={`${party.id}-${party.role}`}><Link to={`/parties/${party.id}`}>{party.displayName}</Link> ({labelFor(party.role)}) </span>)}</p>
          <p>Spaces: {(summary?.spaces ?? data.spaces ?? []).map((space: any) => <span key={space.id}><Link to={`/spaces/${space.id}`}>{space.code} {space.name}</Link> · <Link to={`/assets/${space.assetId}`}>{space.assetName}</Link> </span>)}</p>
          <p>Term: {formatDate(data.startDate)} to {data.endDate ? formatDate(data.endDate) : "open"}</p>
          <p>Current rent: {formatMoney(version?.baseRentCents, version?.currency)}</p>
          <p>Escalation: {formatEscalation(version?.escalationType, version?.escalationValue)}</p>
          {(formatClauses(version?.nnnCamClauses).length === 0) ? <p>No clauses recorded.</p> : formatClauses(version?.nnnCamClauses).map((row) => <p key={row.label}>{row.label}: {row.value}</p>)}
          <p>Balance due: {formatMoney(summary?.balanceDueCents, version?.currency)}</p>
          <p>Deposit held: {formatMoney(summary?.depositHeldCents, version?.currency)}</p>
        </div>
      ) : null}
      {tab === "Terms & Clauses" ? (
        <div className="stack">
          <p>Term: {formatDate(data.startDate)} to {data.endDate ? formatDate(data.endDate) : "open"}</p>
          <p>Current rent: {formatMoney(version?.baseRentCents, version?.currency)}</p>
          <p>Deposit: {formatMoney(version?.depositCents, version?.currency)}</p>
          <p>Escalation: {formatEscalation(version?.escalationType, version?.escalationValue)}</p>
          {(formatClauses(version?.nnnCamClauses).length === 0) ? <p>None recorded</p> : formatClauses(version?.nnnCamClauses).map((row) => <p key={row.label}>{row.label}: {row.value}</p>)}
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
          <li key={`${party.id}-${party.role}`}><Link to={`/parties/${party.id}`}>{party.displayName}</Link> ({labelFor(party.role)})</li>
        ))}</ul>
      ) : null}
      {tab === "Amendments" ? (
        <ol>{data.versions?.map((item: any) => (
          <li key={item.id}>v{item.versionNumber} {labelFor(item.changeType)} · {formatMoney(item.baseRentCents, item.currency)} · {formatDate(item.effectiveDate)}</li>
        ))}</ol>
      ) : null}
      {tab === "Receivables" && id ? <AgreementReceivablesPanel agreementId={id} currency={version?.currency} /> : null}
      {tab === "Deposits" && id ? <AgreementDepositsPanel agreementId={id} /> : null}
      {tab === "Documents" ? <DocumentsPanel documents={data.documents} pendingTriageCount={data.pendingTriageCount} pendingLabel="agreement" role={user.role} onUpload={() => setUploadOpen(true)} /> : null}
      {tab === "Inspections" ? ((data.operations?.inspections ?? []).length === 0 ? <EmptyState>No inspections recorded for this agreement.</EmptyState> : <ul>{data.operations?.inspections?.map((item: any) => <li key={item.id}><Link to={`/operations/inspections/${item.id}`}>{item.type === "move_in" ? "Move-in inspection" : item.type === "move_out" ? "Move-out inspection" : labelFor(item.type)} · {labelFor(item.status)}</Link></li>)}</ul>) : null}
      {tab === "Activity" ? <ActivityFeed items={activity} /> : null}
      <UploadDrawer open={uploadOpen} onClose={() => setUploadOpen(false)} defaultEntityId={data.holdingEntityId} suggestedTarget={id ? { targetType: "agreement", targetId: id, label: data.code } : undefined} suggestedLabel={data.code} />
      <AmendDrawer open={amendOpen} agreement={data} onClose={() => { setAmendOpen(false); reload(); }} />
      <EndDrawer open={endOpen} agreement={data} onClose={() => { setEndOpen(false); reload(); }} />
    </section>
  );
}

function AmendDrawer({ open, agreement, onClose }: { open: boolean; agreement: any; onClose: () => void }) {
  const [step, setStep] = useState(0);
  const [rent, setRent] = useState(centsToInput(agreement.currentVersion?.baseRentCents ?? 0));
  const [endDate, setEndDate] = useState(agreement.endDate ?? "");
  const [reason, setReason] = useState("Scheduled escalation");
  const [effectiveDate, setEffectiveDate] = useState("");
  const [changeType, setChangeType] = useState("escalation");
  const [escalationType, setEscalationType] = useState(agreement.currentVersion?.escalationType ?? "none");
  useEffect(() => {
    setStep(0);
    setRent(centsToInput(agreement.currentVersion?.baseRentCents ?? 0));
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
            <p>Current rent {formatMoney(agreement.currentVersion?.baseRentCents, agreement.currentVersion?.currency)}, ends {agreement.endDate ? formatDate(agreement.endDate) : "open"}.</p>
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
                {["none", "fixed_amount", "fixed_percent", "cpi"].map((item) => <option key={item} value={item}>{labelFor(item)}</option>)}
              </select>
            </label>
            <MoneyField label="Updated rent" currency={agreement.currentVersion?.currency ?? "CAD"} value={rent} onChange={setRent} />
            <label>Renewed end date<input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} /></label>
            <label>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <button type="button" onClick={() => { if (effectiveDate) setStep(2); }}>Review</button>
          </div>
        ) : null}
        {step === 2 ? (
          <div className="stack">
            <p>Before {formatMoney(agreement.currentVersion?.baseRentCents, agreement.currentVersion?.currency)} → after {formatMoney(moneyCentsOrThrow(rent), agreement.currentVersion?.currency)}.</p>
            <button className="primary" type="button" onClick={async () => {
              await api.post(`/api/v1/agreements/${agreement.id}/amend`, {
                effectiveDate,
                changeType,
                escalationType,
                baseRentCents: moneyCentsOrThrow(rent),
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
