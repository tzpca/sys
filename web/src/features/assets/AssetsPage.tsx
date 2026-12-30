import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, type AuthUser, type Page } from "../../api/client";
import { DataTable } from "../../components/DataTable";
import { Drawer } from "../../components/Drawer";
import { canMutate } from "../../format";

interface Asset { id: string; name: string; assetClass: string; holdingEntityId: string; address: string | null }
interface Entity { id: string; legalName: string }
interface SpaceNode { id: string; code: string; name: string; spaceType: string; children: SpaceNode[] }

function Tree({ nodes }: { nodes: SpaceNode[] }) {
  return (
    <ul>
      {nodes.map((node) => (
        <li key={node.id}>
          <Link to={`/spaces/${node.id}`}>{node.code} {node.name}</Link> ({node.spaceType})
          {node.children?.length ? <Tree nodes={node.children} /> : null}
        </li>
      ))}
    </ul>
  );
}

export function AssetsPage({ user }: { user: AuthUser }) {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [entityId, setEntityId] = useState("");
  const [tree, setTree] = useState<SpaceNode[]>([]);
  const [selectedAsset, setSelectedAsset] = useState("");
  const [drawer, setDrawer] = useState<"asset" | "space" | null>(null);
  const mutate = canMutate(user.role);
  const [params] = useSearchParams();
  useEffect(() => {
    const next = params.get("new");
    if (mutate && next === "asset") {
      setDrawer("asset");
    }
    if (mutate && next === "space") {
      setDrawer("space");
    }
  }, [params, mutate]);

  async function reload() {
    const query = entityId ? `?holdingEntityId=${entityId}&limit=200` : "?limit=200";
    const page = await api.get<Page<Asset>>(`/api/v1/assets${query}`);
    setAssets(page.items);
    const entityPage = await api.get<Page<Entity>>("/api/v1/entities?limit=200");
    setEntities(entityPage.items);
  }

  useEffect(() => {
    reload().catch(() => undefined);
  }, [entityId]);

  useEffect(() => {
    if (!selectedAsset) {
      setTree([]);
      return;
    }
    api.get<{ items: SpaceNode[] }>(`/api/v1/assets/${selectedAsset}/space-tree`).then((data) => setTree(data.items));
  }, [selectedAsset]);

  return (
    <section className="stack">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h1>Assets</h1>
        {mutate ? (
          <div className="row">
            <button type="button" onClick={() => setDrawer("asset")}>New Asset</button>
            <button type="button" onClick={() => setDrawer("space")}>New Space</button>
          </div>
        ) : null}
      </div>
      <label>
        Holding Entity filter
        <select value={entityId} onChange={(event) => setEntityId(event.target.value)}>
          <option value="">All entities</option>
          {entities.map((entity) => (
            <option key={entity.id} value={entity.id}>{entity.legalName}</option>
          ))}
        </select>
      </label>
      <DataTable
        columns={[
          { key: "name", label: "Asset" },
          { key: "class", label: "Class" },
          { key: "address", label: "Address" },
        ]}
        rows={assets.map((asset) => ({
          name: <Link to={`/assets/${asset.id}`}>{asset.name}</Link>,
          class: asset.assetClass,
          address: asset.address ?? "—",
        }))}
      />
      <label>
        Space tree explorer
        <select value={selectedAsset} onChange={(event) => setSelectedAsset(event.target.value)}>
          <option value="">Select an asset</option>
          {assets.map((asset) => (
            <option key={asset.id} value={asset.id}>{asset.name}</option>
          ))}
        </select>
      </label>
      <Tree nodes={tree} />
      <AssetDrawer open={drawer === "asset"} entities={entities} onClose={() => setDrawer(null)} onSaved={reload} />
      <SpaceDrawer open={drawer === "space"} assets={assets} onClose={() => setDrawer(null)} onSaved={reload} />
    </section>
  );
}

function AssetDrawer({
  open, entities, onClose, onSaved,
}: { open: boolean; entities: Entity[]; onClose: () => void; onSaved: () => void }) {
  const navigate = useNavigate();
  const [holdingEntityId, setHoldingEntityId] = useState("");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [assetClass, setAssetClass] = useState("commercial");
  const [review, setReview] = useState(false);
  return (
    <Drawer title="New Asset" open={open} onClose={onClose}>
      {!review ? (
        <div className="stack">
          <label>Holding Entity
            <select value={holdingEntityId} onChange={(e) => setHoldingEntityId(e.target.value)}>
              <option value="">Select</option>
              {entities.map((entity) => <option key={entity.id} value={entity.id}>{entity.legalName}</option>)}
            </select>
          </label>
          <label>Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>Address<input value={address} onChange={(e) => setAddress(e.target.value)} /></label>
          <label>Asset class<input value={assetClass} onChange={(e) => setAssetClass(e.target.value)} /></label>
          <button type="button" onClick={() => setReview(true)}>Review</button>
        </div>
      ) : (
        <div className="stack">
          <p>Create asset {name}?</p>
          <button className="primary" type="button" onClick={async () => {
            const created = await api.post<{ id: string }>("/api/v1/assets", { holdingEntityId, name, address, assetClass, currency: "CAD" });
            onSaved(); onClose(); setReview(false);
            navigate(`/assets/${created.id}`);
          }}>Save</button>
        </div>
      )}
    </Drawer>
  );
}

function SpaceDrawer({
  open, assets, onClose, onSaved,
}: { open: boolean; assets: Asset[]; onClose: () => void; onSaved: () => void }) {
  const navigate = useNavigate();
  const [assetId, setAssetId] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [spaceType, setSpaceType] = useState("commercial");
  const [parentSpaceId, setParentSpaceId] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");
  return (
    <Drawer title="New Space" open={open} onClose={onClose}>
      {!review ? (
        <div className="stack">
          <label>Asset
            <select value={assetId} onChange={(e) => setAssetId(e.target.value)}>
              <option value="">Select</option>
              {assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
            </select>
          </label>
          <label>Parent space id<input value={parentSpaceId} onChange={(e) => setParentSpaceId(e.target.value)} /></label>
          <label>Code<input value={code} onChange={(e) => setCode(e.target.value)} /></label>
          <label>Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>Type
            <select value={spaceType} onChange={(e) => setSpaceType(e.target.value)}>
              {["residential", "commercial", "industrial", "land", "parking", "storage"].map((type) => (
                <option key={type}>{type}</option>
              ))}
            </select>
          </label>
          <label>Effective from<input type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} required /></label>
          <button type="button" onClick={() => setReview(true)}>Review</button>
        </div>
      ) : (
        <div className="stack">
          <p>Create space {code} {name}?</p>
          {error ? <p role="alert">{error}</p> : null}
          <button className="primary" type="button" onClick={async () => {
            try {
              const created = await api.post<{ id: string }>("/api/v1/spaces", {
                assetId, parentSpaceId: parentSpaceId || null, code, name, spaceType,
                effectiveFrom, isExclusive: true,
              });
              onSaved(); onClose(); setReview(false);
              navigate(`/spaces/${created.id}`);
            } catch (err) {
              setError(err instanceof Error ? err.message : "Unable to save");
            }
          }}>Save</button>
        </div>
      )}
    </Drawer>
  );
}
