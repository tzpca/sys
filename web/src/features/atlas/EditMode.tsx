import { useState } from "react";
import { ConfirmDrawer } from "../../components/ConfirmDrawer";

export function EditMode({
  tool,
  setTool,
  lat,
  lng,
  setLat,
  setLng,
  dirty,
  summary,
  reshapeBlockedReason,
  onUndo,
  onRedo,
  onSave,
  onDiscard,
}: {
  tool: string;
  setTool: (tool: string) => void;
  lat: string;
  lng: string;
  setLat: (value: string) => void;
  setLng: (value: string) => void;
  dirty: boolean;
  summary: string;
  reshapeBlockedReason?: string | null;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onDiscard: () => void;
}) {
  const [review, setReview] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  return (
    <div className="atlas-edit atlas-edit-toolbar">
      <p className="banner" role="status">Editing map boundaries</p>
      {["pin", "draw", "reshape", "split", "merge"].map((item) => (
        <button
          key={item}
          type="button"
          className={tool === item ? "primary" : ""}
          disabled={item === "reshape" && Boolean(reshapeBlockedReason)}
          onClick={() => setTool(item)}
        >
          {item === "pin" ? "Place pin" : item === "draw" ? "Draw boundary" : item === "reshape" ? "Reshape" : item === "split" ? "Split boundary" : "Merge boundaries"}
        </button>
      ))}
      <button type="button" onClick={onUndo}>Undo</button>
      <button type="button" onClick={onRedo}>Redo</button>
      <div className="atlas-edit-coords">
        <label>Latitude<input value={lat} onChange={(e) => setLat(e.target.value)} /></label>
        <label>Longitude<input value={lng} onChange={(e) => setLng(e.target.value)} /></label>
      </div>
      {!review ? (
        <>
          <button type="button" onClick={() => setReview(true)} disabled={!dirty}>Save</button>
          <button type="button" onClick={() => { if (!dirty) onDiscard(); else setDiscardOpen(true); }}>Discard</button>
        </>
      ) : (
        <>
          <p>{summary}</p>
          <button className="primary" type="button" onClick={() => { setReview(false); onSave(); }}>Confirm save</button>
          <button type="button" onClick={() => setReview(false)}>Cancel</button>
        </>
      )}
      {reshapeBlockedReason ? <p role="status">{reshapeBlockedReason}</p> : null}
      <ConfirmDrawer
        title="Discard changes"
        open={discardOpen}
        onClose={() => setDiscardOpen(false)}
        summary="Discard unsaved map changes?"
        confirmLabel="Discard"
        onConfirm={onDiscard}
      />
    </div>
  );
}
