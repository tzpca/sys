import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../../api/client";
import { ActivityFeed } from "../../components/ActivityFeed";
import { Breadcrumbs } from "../../components/Breadcrumbs";
import { DossierHeader } from "../../components/DossierHeader";

export function PartyDossier() {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState("Profile");
  const [activity, setActivity] = useState<any[]>([]);
  useEffect(() => {
    if (!id) return;
    api.get(`/api/v1/parties/${id}`).then(setData);
    api.get<{ items: any[] }>(`/api/v1/activity?targetType=party&targetId=${id}`).then((result) => setActivity(result.items));
  }, [id]);
  if (!data) return <p>Loading…</p>;
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Parties", to: "/parties" }, { label: data.displayName }]} />
      <DossierHeader title={data.displayName} status={data.kind} kpis={[
        { label: "Roles", value: String(data.roles?.length ?? 0) },
        { label: "Agreements", value: String(data.agreements?.length ?? 0) },
        { label: "Email", value: data.email ?? "—" },
      ]} />
      <div className="tabs">
        {["Profile", "Roles & Agreements", "Activity"].map((item) => (
          <button key={item} type="button" className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item}</button>
        ))}
      </div>
      {tab === "Profile" ? (
        <div className="stack">
          <p>Phone: {data.phone ?? "None"}</p>
          <p>Address: {data.address ?? "None"}</p>
        </div>
      ) : null}
      {tab === "Roles & Agreements" ? (
        <div>
          <ul>{data.roles?.map((role: any) => <li key={role.id}>{role.role}</li>)}</ul>
          <ul>{data.agreements?.map((item: any) => (
            <li key={`${item.id}-${item.role}`}>
              <Link to={`/agreements/${item.id}`}>{item.code}</Link> ({item.status}, {item.role})
            </li>
          ))}</ul>
        </div>
      ) : null}
      {tab === "Activity" ? <ActivityFeed items={activity} /> : null}
    </section>
  );
}
