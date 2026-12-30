import { useState, type ReactNode } from "react";

export function ActionsMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="actions-menu">
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        Actions
      </button>
      {open ? (
        <div role="menu" className="stack" style={{ marginTop: 8 }} onClick={() => setOpen(false)}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
