import { Link } from "react-router-dom";
import { existingFileHref, existingVaultListHref, type DuplicateFileHit } from "../../../../src/modules/vault/approval-payload";

export function DuplicateWarning({
  duplicates,
  onReject,
}: {
  duplicates?: DuplicateFileHit[] | null;
  onReject?: () => void;
}) {
  if (!duplicates?.length) return null;
  const href = existingFileHref(duplicates) ?? existingVaultListHref(duplicates);
  return (
    <div>
      Duplicate warning: {duplicates.map((dup) => dup.title).filter(Boolean).join(", ")}
      {href ? <> · <Link to={href}>Open existing file</Link></> : null}
      {onReject ? <> · <button type="button" onClick={onReject}>Reject as duplicate</button></> : null}
    </div>
  );
}
