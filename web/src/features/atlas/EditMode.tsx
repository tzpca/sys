import { useState } from "react";

export function EditMode({
  tool,
  setTool,
  lat,
  lng,
  setLat,
  setLng,
  dirty,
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
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onDiscard: () => void;
}) {
  const [review, setReview] = useState(false);
  return (
    <div className="stack atlas-edit">
      <p className="banner" role="status">Editing map boundaries</p>
      <div className="row">
        {["pin", "draw", "reshape", "split", "merge"].map((item) => (
          <button key={item} type="button" className={tool === item ? "primary" : ""} onClick={() => setTool(item)}>
            {item === "pin" ? "Place pin" : item === "draw" ? "Draw boundary" : item === "reshape" ? "Reshape" : item === "split" ? "Split boundary" : "Merge boundaries"}
          </button>
        ))}
        <button type="button" onClick={onUndo}>Undo</button>
        <button type="button" onClick={onRedo}>Redo</button>
      </div>
      <label>Latitude<input value={lat} onChange={(e) => setLat(e.target.value)} /></label>
      <label>Longitude<input value={lng} onChange={(e) => setLng(e.target.value)} /></label>
      {!review ? (
        <div className="row">
          <button type="button" onClick={() => setReview(true)} disabled={!dirty}>Save</button>
          <button type="button" onClick={onDiscard}>Discard</button>
        </div>
      ) : (
        <div className="stack">
          <p>Review location {lat}, {lng} before saving.</p>
          <button className="primary" type="button" onClick={() => { setReview(false); onSave(); }}>Confirm save</button>
          <button type="button" onClick={() => setReview(false)}>Cancel</button>
        </div>
      )}
    </div>
  );
}
