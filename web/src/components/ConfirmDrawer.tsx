import { useState, type ReactNode } from "react";
import { Drawer } from "./Drawer";

export function ConfirmDrawer({
  title,
  open,
  onClose,
  summary,
  confirmLabel,
  onConfirm,
  children,
}: {
  title: string;
  open: boolean;
  onClose: () => void;
  summary: string;
  confirmLabel: string;
  onConfirm: () => Promise<void> | void;
  children?: ReactNode;
}) {
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function close() {
    setReview(false);
    setError(null);
    onClose();
  }

  return (
    <Drawer title={title} open={open} onClose={close}>
      <div className="stack">
        {children}
        {review ? <p>{summary}</p> : null}
        {error ? <p>{error}</p> : null}
        {!review ? (
          <button type="button" className="primary" onClick={() => setReview(true)}>Review</button>
        ) : (
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                close();
              } catch (err) {
                setError(err instanceof Error ? err.message : "Unable to save");
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </button>
        )}
      </div>
    </Drawer>
  );
}
