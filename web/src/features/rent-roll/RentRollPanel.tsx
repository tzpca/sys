import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type Page } from "../../api/client";
import { DataTable } from "../../components/DataTable";
import { StatusBadge } from "../../components/StatusBadge";
import { formatMoney } from "../../format";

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
}

export function RentRollPanel() {
  const [entityId, setEntityId] = useState("");
  const [assetId, setAssetId] = useState("");
  const [spaceType, setSpaceType] = useState("");
  const [occupancy, setOccupancy] = useState("all");
  const [rows, setRows] = useState<Row[]>([]);
  const [entities, setEntities] = useState<Array<{ id: string; legalName: string }>>([]);
  const [assets, setAssets] = useState<Array<{ id: string; name: string }>>([]);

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
    api.get<Page<Row>>(`/api/v1/rent-roll?${params}`).then((page) => setRows(page.items));
  }, [entityId, assetId, spaceType, occupancy]);

  return (
    <div className="stack">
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
              <option key={type}>{type}</option>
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
      </div>
      <DataTable
        columns={[
          { key: "entity", label: "Holding Entity" },
          { key: "asset", label: "Asset" },
          { key: "space", label: "Space" },
          { key: "area", label: "Area (sq ft)" },
          { key: "occupancy", label: "Occupancy" },
          { key: "parties", label: "Parties" },
          { key: "term", label: "Term" },
          { key: "rent", label: "Current rent" },
          { key: "escalation", label: "Escalation" },
          { key: "deposit", label: "Deposit" },
          { key: "charged", label: "Charged" },
          { key: "paid", label: "Paid" },
          { key: "outstanding", label: "Outstanding" },
          { key: "overdue", label: "Overdue" },
          { key: "held", label: "Deposit held" },
        ]}
        rows={rows.map((row) => ({
          entity: <Link to={`/entities/${row.holdingEntityId}`}>{row.holdingEntityName}</Link>,
          asset: <Link to={`/assets/${row.assetId}`}>{row.assetName}</Link>,
          space: <Link to={`/spaces/${row.spaceId}`}>{row.spaceCode} {row.spaceName} ({row.spaceType})</Link>,
          area: row.areaSqFt ?? "—",
          occupancy: <StatusBadge status={row.occupancy} />,
          parties: row.parties.map((party) => (
            <Link key={party.id} to={`/parties/${party.id}`}>{party.displayName} </Link>
          )),
          term: row.agreementId ? <Link to={`/agreements/${row.agreementId}`}>{row.startDate} → {row.endDate ?? "open"}</Link> : "—",
          rent: formatMoney(row.baseRentCents, row.currency),
          escalation: row.escalationType ?? "—",
          deposit: formatMoney(row.depositCents, row.currency),
          charged: row.agreementId ? <Link to={`/agreements/${row.agreementId}`}>{formatMoney(row.chargedCents ?? 0, row.currency)}</Link> : "—",
          paid: formatMoney(row.paidCents ?? 0, row.currency),
          outstanding: formatMoney(row.outstandingCents ?? 0, row.currency),
          overdue: formatMoney(row.overdueCents ?? 0, row.currency),
          held: formatMoney(row.depositHeldCents ?? 0, row.currency),
        }))}
      />
    </div>
  );
}
