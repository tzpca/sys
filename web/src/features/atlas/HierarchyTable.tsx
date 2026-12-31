import { Link } from "react-router-dom";
import { ActionsMenu } from "../../components/ActionsMenu";
import { canMutate, formatArea, labelFor, occupancyIcon, occupancyLabel } from "../../format";

export function HierarchyTable({
  items,
  highlight,
  role,
  onSplit,
  onMerge,
}: {
  items: Array<{ asset: any; spaces: any[] }>;
  highlight: string | null;
  role: string;
  onSplit?: (space: any) => void;
  onMerge?: (space: any) => void;
}) {
  const mutate = canMutate(role);
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Record</th>
            <th>Type</th>
            <th>Area</th>
            <th>Occupancy</th>
            <th>Tenant</th>
            <th>Map</th>
            {mutate ? <th>Actions</th> : null}
          </tr>
        </thead>
        <tbody>
          {items.map((group) => (
            <HierarchyGroup
              key={group.asset.id}
              group={group}
              highlight={highlight}
              mutate={mutate}
              onSplit={onSplit}
              onMerge={onMerge}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function occupancyText(space: any): string {
  const status = space.status === "retired" ? "retired" : space.occupancy ?? space.statusLabel ?? "vacant";
  const summary = space.tenantSummary ? ` · ${space.tenantSummary}` : "";
  return `${occupancyIcon(status)} ${occupancyLabel(status)}${summary}`;
}

function HierarchyGroup({
  group, highlight, mutate, onSplit, onMerge,
}: {
  group: { asset: any; spaces: any[] };
  highlight: string | null;
  mutate: boolean;
  onSplit?: (space: any) => void;
  onMerge?: (space: any) => void;
}) {
  return (
    <>
      <tr className={highlight === `asset:${group.asset.id}` ? "highlight" : ""}>
        <td><Link to={`/assets/${group.asset.id}`}>{group.asset.name}</Link></td>
        <td>Property</td>
        <td>{group.asset.totalAreaSqFt != null ? formatArea(group.asset.totalAreaSqFt) : "Area not recorded"}</td>
        <td className="nowrap">{occupancyText({ occupancy: group.asset.occupancy, status: "active" })}</td>
        <td>{(group.spaces.flatMap((space) => space.tenantSummary ? [space.tenantSummary] : [])[0]) ?? "—"}</td>
        <td><Link to={`/assets/atlas?select=asset:${group.asset.id}`}>View on map</Link></td>
        {mutate ? <td>—</td> : null}
      </tr>
      {group.spaces.map((space) => {
        const retired = space.status === "retired";
        return (
          <tr key={space.id} id={`hier-${space.id}`} className={highlight === `space:${space.id}` ? "highlight" : ""}>
            <td>
              <Link to={`/spaces/${space.id}`}>{space.code} {space.name}</Link>
            </td>
            <td>{labelFor(space.spaceType)}</td>
            <td>{space.totalAreaSqFt != null || space.areaSqFt != null ? formatArea(space.totalAreaSqFt ?? space.areaSqFt) : "Area not recorded"}</td>
            <td className="nowrap">{occupancyText(space)}</td>
            <td>{space.tenant ?? space.tenantSummary ?? "—"}</td>
            <td><Link to={`/assets/atlas?select=space:${space.id}`}>View on map</Link></td>
            {mutate ? (
              <td>
                {!retired ? (
                  <ActionsMenu>
                    <button type="button" onClick={() => onSplit?.(space)}>Split space</button>
                    <button type="button" onClick={() => onMerge?.(space)}>Merge with…</button>
                  </ActionsMenu>
                ) : "—"}
              </td>
            ) : null}
          </tr>
        );
      })}
    </>
  );
}
