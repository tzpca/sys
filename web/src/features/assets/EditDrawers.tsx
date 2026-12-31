import { useEffect, useState } from "react";
import { api } from "../../api/client";
import { Drawer } from "../../components/Drawer";

export function EditEntityDrawer({
  open, entity, onClose, onSaved,
}: { open: boolean; entity: any; onClose: () => void; onSaved: () => void }) {
  const [legalName, setLegalName] = useState(entity?.legalName ?? "");
  const [notes, setNotes] = useState(entity?.notes ?? "");
  const [splits, setSplits] = useState<Array<{ name: string; percent: string }>>(
    (entity?.ownershipSplits ?? []).map((split: any) => ({ name: split.name ?? split.partyName ?? "", percent: String((Number(split.percentBps ?? 0) / 100).toFixed(2)) })),
  );
  const [review, setReview] = useState(false);
  useEffect(() => {
    setLegalName(entity?.legalName ?? "");
    setNotes(entity?.notes ?? "");
    setSplits((entity?.ownershipSplits ?? []).map((split: any) => ({ name: split.name ?? split.partyName ?? "", percent: String((Number(split.percentBps ?? 0) / 100).toFixed(2)) })));
    setReview(false);
  }, [entity?.id, entity?.updatedAt, open]);
  return (
    <Drawer title="Edit Holding Entity" open={open} onClose={onClose}>
      {!review ? (
        <div className="stack">
          <label>Legal name<input value={legalName} onChange={(e) => setLegalName(e.target.value)} /></label>
          <label>Notes<textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
          {splits.map((split, index) => (
            <div key={index} className="row">
              <label>Owner<input value={split.name} onChange={(e) => setSplits(splits.map((item, i) => i === index ? { ...item, name: e.target.value } : item))} /></label>
              <label>Share<input value={split.percent} onChange={(e) => setSplits(splits.map((item, i) => i === index ? { ...item, percent: e.target.value } : item))} /></label>
              <button type="button" onClick={() => setSplits(splits.filter((_, i) => i !== index))}>Remove</button>
            </div>
          ))}
          <button type="button" onClick={() => setSplits([...splits, { name: "", percent: "0.00" }])}>Add owner</button>
          <button type="button" onClick={() => setReview(true)}>Review</button>
        </div>
      ) : (
        <div className="stack">
          <p>Save changes to {legalName}?</p>
          <button className="primary" type="button" onClick={async () => {
            await api.patch(`/api/v1/entities/${entity.id}`, {
              legalName, notes, ownershipSplits: splits.map((split) => ({ name: split.name, percentBps: Math.round(Number(split.percent) * 100) })),
            });
            onSaved(); onClose();
          }}>Save</button>
        </div>
      )}
    </Drawer>
  );
}

export function EditAssetDrawer({
  open, asset, onClose, onSaved,
}: { open: boolean; asset: any; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(asset?.name ?? "");
  const [address, setAddress] = useState(asset?.address ?? "");
  const [assetClass, setAssetClass] = useState(asset?.assetClass ?? "");
  const [review, setReview] = useState(false);
  useEffect(() => {
    setName(asset?.name ?? "");
    setAddress(asset?.address ?? "");
    setAssetClass(asset?.assetClass ?? "");
    setReview(false);
  }, [asset?.id, asset?.updatedAt, open]);
  return (
    <Drawer title="Edit Asset" open={open} onClose={onClose}>
      {!review ? (
        <div className="stack">
          <label>Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>Address<input value={address} onChange={(e) => setAddress(e.target.value)} /></label>
          <label>Asset class<input value={assetClass} onChange={(e) => setAssetClass(e.target.value)} /></label>
          <button type="button" onClick={() => setReview(true)}>Review</button>
        </div>
      ) : (
        <div className="stack">
          <p>Save changes to {name}?</p>
          <button className="primary" type="button" onClick={async () => {
            await api.patch(`/api/v1/assets/${asset.id}`, { name, address, assetClass });
            onSaved(); onClose();
          }}>Save</button>
        </div>
      )}
    </Drawer>
  );
}

export function EditSpaceDrawer({
  open, space, onClose, onSaved,
}: { open: boolean; space: any; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(space?.name ?? "");
  const [code, setCode] = useState(space?.code ?? "");
  const [effectiveFrom, setEffectiveFrom] = useState(space?.effectiveFrom ?? "");
  const [review, setReview] = useState(false);
  useEffect(() => {
    setName(space?.name ?? "");
    setCode(space?.code ?? "");
    setEffectiveFrom(space?.effectiveFrom ?? "");
    setReview(false);
  }, [space?.id, space?.updatedAt, open]);
  return (
    <Drawer title="Edit Space" open={open} onClose={onClose}>
      {!review ? (
        <div className="stack">
          <label>Code<input value={code} onChange={(e) => setCode(e.target.value)} /></label>
          <label>Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>Effective from<input type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} /></label>
          <button type="button" onClick={() => setReview(true)}>Review</button>
        </div>
      ) : (
        <div className="stack">
          <p>Save changes to {code} {name}?</p>
          <button className="primary" type="button" onClick={async () => {
            await api.patch(`/api/v1/spaces/${space.id}`, { code, name, effectiveFrom });
            onSaved(); onClose();
          }}>Save</button>
        </div>
      )}
    </Drawer>
  );
}

export function EditPartyDrawer({
  open, party, onClose, onSaved,
}: { open: boolean; party: any; onClose: () => void; onSaved: () => void }) {
  const [displayName, setDisplayName] = useState(party?.displayName ?? "");
  const [email, setEmail] = useState(party?.email ?? "");
  const [phone, setPhone] = useState(party?.phone ?? "");
  const [review, setReview] = useState(false);
  useEffect(() => {
    setDisplayName(party?.displayName ?? "");
    setEmail(party?.email ?? "");
    setPhone(party?.phone ?? "");
    setReview(false);
  }, [party?.id, party?.updatedAt, open]);
  return (
    <Drawer title="Edit Party" open={open} onClose={onClose}>
      {!review ? (
        <div className="stack">
          <label>Display name<input value={displayName} onChange={(e) => setDisplayName(e.target.value)} /></label>
          <label>Email<input value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label>Phone<input value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
          <button type="button" onClick={() => setReview(true)}>Review</button>
        </div>
      ) : (
        <div className="stack">
          <p>Save changes to {displayName}?</p>
          <button className="primary" type="button" onClick={async () => {
            await api.patch(`/api/v1/parties/${party.id}`, { displayName, email: email || null, phone: phone || null });
            onSaved(); onClose();
          }}>Save</button>
        </div>
      )}
    </Drawer>
  );
}
