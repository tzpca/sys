import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type Page } from "../../api/client";
import { DataTable } from "../../components/DataTable";
import { StatusBadge } from "../../components/StatusBadge";
import { formatArea, formatMoney, labelFor, rentRollTermParts } from "../../format";

interface Row {
  spaceId: string;
  spaceCode: string;
  spaceName: string;
  spaceType: string;
  areaSqFt: number | null;
  assetId: string;
  assetName: string;
  holdingEntityId: string;
  holdingEntityName: string;
  occupancy: string;
  tenantSummary?: string | null;
  agreementId: string | null;
  agreementCode: string | null;
  startDate: string | null;
  endDate: string | null;
  parties: Array<{ id: string; displayName: string }>;
  baseRentCents: number | null;
  currency: string;
  depositCents: number | null;
  escalationType: string | null;
  chargedCents?: number;
  paidCents?: number;
  outstandingCents?: number;
  overdueCents?: number;
  depositHeldCents?: number;
  continuedFromLineage?: boolean;
}

interface CurrencyTotals {
  baseRentCents: number;
  depositCents: number;
  chargedCents: number;
  paidCents: number;
  outstandingCents: number;
  overdueCents: number;
  depositHeldCents: number;
}

interface RentRollPage extends Page<Row> {
  totalsByCurrency?: Record<string, CurrencyTotals>;
}

const OPTIONAL = ["Charged", "Paid", "Overdue", "Deposit", "Escalation"] as const;

export function RentRollPanel() {
  const [entityId, setEntityId] = useState("");
  const [assetId, setAssetId] = useState("");
  const [spaceType, setSpaceType] = useState("");
  const [occupancy, setOccupancy] = useState("all");
  const [rows, setRows] = useState<Row[]>([]);
  const [entities, setEntities] = useState<Array<{ id: string; legalName: string }>>([]);
  const [assets, setAssets] = useState<Array<{ id: string; name: string }>>([]);
  const [extra, setExtra] = useState<string[]>([]);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [totalsByCurrency, setTotalsByCurrency] = useState<Record<string, CurrencyTotals>>({});

  useEffect(() => {
    api.get<Page<{ id: string; legalName: string }>>("/api/v1/entities?limit=200").then((page) => setEntities(page.items));
    api.get<Page<{ id: string; name: string }>>("/api/v1/assets?limit=200").then((page) => setAssets(page.items));
  }, []);

  useEffect(() => {
    const params = new URLSearchParams({ limit: "200" });
    if (entityId) params.set("entityId", entityId);
    if (assetId) params.set("assetId", assetId);
    if (spaceType) params.set("spaceType", spaceType);
    if (occupancy) params.set("occupancy", occupancy);
    api.get<RentRollPage>(`/api/v1/rent-roll?${params}`).then((page) => {
      setRows(page.items);
      setTotalsByCurrency(page.totalsByCurrency ?? {});
    });
  }, [entityId, assetId, spaceType, occupancy]);

  const columns = [
    { key: "entity", label: "Holding Entity" },
    { key: "place", label: "Property / Space" },
    { key: "area", label: "Area" },
    { key: "occupancy", label: "Occupancy" },
    { key: "parties", label: "Tenants" },
    { key: "term", label: "Term" },
    { key: "rent", label: "Rent" },
    { key: "outstanding", label: "Outstanding" },
    { key: "held", label: "Deposit held" },
    ...(extra.includes("Charged") ? [{ key: "charged", label: "Charged" }] : []),
    ...(extra.includes("Paid") ? [{ key: "paid", label: "Paid" }] : []),
    ...(extra.includes("Overdue") ? [{ key: "overdue", label: "Overdue" }] : []),
    ...(extra.includes("Deposit") ? [{ key: "deposit", label: "Deposit" }] : []),
    ...(extra.includes("Escalation") ? [{ key: "escalation", label: "Escalation" }] : []),
  ];

  return (
    <div className="stack rent-roll">
      <div className="row">
        <label>Holding Entity
          <select value={entityId} onChange={(e) => setEntityId(e.target.value)}>
            <option value="">All</option>
            {entities.map((entity) => <option key={entity.id} value={entity.id}>{entity.legalName}</option>)}
          </select>
        </label>
        <label>Asset
          <select value={assetId} onChange={(e) => setAssetId(e.target.value)}>
            <option value="">All</option>
            {assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
          </select>
        </label>
        <label>Space Type
          <select value={spaceType} onChange={(e) => setSpaceType(e.target.value)}>
            <option value="">All</option>
            {["residential", "commercial", "industrial", "land", "parking", "storage"].map((type) => (
              <option key={type} value={type}>{labelFor(type)}</option>
            ))}
          </select>
        </label>
        <label>Occupancy
          <select value={occupancy} onChange={(e) => setOccupancy(e.target.value)}>
            <option value="all">All</option>
            <option value="occupied">Occupied</option>
            <option value="vacant">Vacant</option>
          </select>
        </label>
        <button type="button" onClick={() => setColumnsOpen((value) => !value)}>Columns</button>
      </div>
      {columnsOpen ? (
        <div className="columns-panel stack">
          {OPTIONAL.map((label) => (
            <label key={label} className="row">
              <input
                type="checkbox"
                checked={extra.includes(label)}
                onChange={(event) => setExtra((current) => event.target.checked ? [...current, label] : current.filter((item) => item !== label))}
              />
              {label}
            </label>
          ))}
        </div>
      ) : null}
      <DataTable
        columns={columns}
        rows={rows.map((row) => {
          const term = rentRollTermParts(row.agreementCode, row.startDate, row.endDate);
          return {
            entity: <Link to={`/entities/${row.holdingEntityId}`}>{row.holdingEntityName}</Link>,
            place: (
              <span className="wrap-name">
                <Link to={`/assets/${row.assetId}`}>{row.assetName}</Link>
                {" · "}
                <Link className="nowrap" to={`/spaces/${row.spaceId}`}>{row.spaceCode} {row.spaceName}</Link>
                {` (${labelFor(row.spaceType)})`}
              </span>
            ),
            area: <span className="nowrap num">{row.areaSqFt != null ? formatArea(row.areaSqFt) : "—"}</span>,
            occupancy: (
              <span>
                <StatusBadge status={row.occupancy} occupancy />
                {row.tenantSummary ? <span className="muted"> {row.tenantSummary}</span> : null}
              </span>
            ),
            parties: row.parties.length > 0
              ? row.parties.map((party) => (
                <Link key={party.id} to={`/parties/${party.id}`}>{party.displayName} </Link>
              ))
              : (row.tenantSummary ?? "—"),
            term: row.agreementId && term ? (
              <span className="term-stack">
                <Link className="term-stack" to={`/agreements/${row.agreementId}`}>
                  <span className="nowrap">{term.code}</span>
                  <span className="nowrap">{term.dates}</span>
                </Link>
                {row.continuedFromLineage ? <span className="muted">Continued shared agreement</span> : null}
              </span>
            ) : "—",
            rent: <span className="nowrap num">{formatMoney(row.baseRentCents, row.currency)}</span>,
            escalation: labelFor(row.escalationType ?? "none"),
            deposit: <span className="nowrap num">{formatMoney(row.depositCents, row.currency)}</span>,
            charged: row.agreementId ? <Link className="nowrap num" to={`/agreements/${row.agreementId}`}>{formatMoney(row.chargedCents ?? 0, row.currency)}</Link> : "—",
            paid: <span className="nowrap num">{formatMoney(row.paidCents ?? 0, row.currency)}</span>,
            outstanding: <span className="nowrap num">{formatMoney(row.outstandingCents ?? 0, row.currency)}</span>,
            overdue: <span className="nowrap num">{formatMoney(row.overdueCents ?? 0, row.currency)}</span>,
            held: <span className="nowrap num">{formatMoney(row.depositHeldCents ?? 0, row.currency)}</span>,
          };
        })}
      />
      <section className="stack rent-roll-totals">
        <h2>Total for filtered results</h2>
        {Object.keys(totalsByCurrency).length === 0 ? (
          <p className="muted">No agreement totals for the current filters.</p>
        ) : (
          <ul className="rent-roll-totals-list">
            {Object.entries(totalsByCurrency).map(([currency, totals]) => (
              <li key={currency}>
                <strong>{currency}</strong>
                {` · Rent ${formatMoney(totals.baseRentCents, currency)}`}
                {` · Deposit ${formatMoney(totals.depositCents, currency)}`}
                {` · Charged ${formatMoney(totals.chargedCents, currency)}`}
                {` · Paid ${formatMoney(totals.paidCents, currency)}`}
                {` · Outstanding ${formatMoney(totals.outstandingCents, currency)}`}
                {` · Overdue ${formatMoney(totals.overdueCents, currency)}`}
                {` · Deposit held ${formatMoney(totals.depositHeldCents, currency)}`}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
