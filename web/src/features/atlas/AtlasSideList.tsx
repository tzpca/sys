import { Link } from "react-router-dom";
import { formatArea, occupancyIcon, occupancyLabel } from "../../format";

export function AtlasSideList({
  items,
  selected,
  onShowHierarchy,
}: {
  items: Array<{ asset: any; spaces: any[] }>;
  selected: string | null;
  onShowHierarchy: (select: string) => void;
}) {
  return (
    <ul className="atlas-side-list">
      {items.map((group) => (
        <li key={group.asset.id}>
          <SideRow
            id={`asset:${group.asset.id}`}
            label={group.asset.name}
            occupancy={group.asset.occupancy ?? "vacant"}
            area={group.asset.totalAreaSqFt}
            selected={selected}
            href={`/assets/${group.asset.id}`}
            onShowHierarchy={onShowHierarchy}
            depth={0}
          />
          <ul className="atlas-side-list">
            {group.spaces.map((space) => (
              <li key={space.id}>
                <SideRow
                  id={`space:${space.id}`}
                  label={`${space.code} ${space.name}`}
                  occupancy={space.status === "retired" ? "retired" : space.occupancy ?? "vacant"}
                  summary={space.tenantSummary}
                  area={space.totalAreaSqFt ?? space.areaSqFt}
                  selected={selected}
                  href={`/spaces/${space.id}`}
                  onShowHierarchy={onShowHierarchy}
                  depth={space.parentSpaceId ? 2 : 1}
                />
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

function SideRow({
  id, label, occupancy, summary, area, selected, href, onShowHierarchy, depth,
}: {
  id: string;
  label: string;
  occupancy: string;
  summary?: string | null;
  area?: number | null;
  selected: string | null;
  href: string;
  onShowHierarchy: (select: string) => void;
  depth: number;
}) {
  const active = selected === id;
  return (
    <div className={`atlas-side-row ${active ? "highlight" : ""}`} style={{ paddingLeft: 8 + depth * 12 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <Link className="name" to={href} title={label}>{label}</Link>
        <span className="badge nowrap">{occupancyIcon(occupancy)} {occupancyLabel(occupancy)}</span>
      </div>
      {summary ? <div className="muted atlas-side-summary">{summary}</div> : null}
      {area != null ? <div className="muted">{formatArea(area)}</div> : null}
      {active ? (
        <div className="row">
          <Link to={href}>Open dossier</Link>
          <button type="button" onClick={() => onShowHierarchy(id)}>Show in hierarchy</button>
        </div>
      ) : null}
    </div>
  );
}
