import type { Repository } from "../db/repository.js";
import type { Hierarchy, HierarchyLease, HierarchySpace } from "../types.js";

export function buildHierarchy(repo: Repository): Hierarchy {
  const tenants = new Map(repo.listTenants().map((tenant) => [tenant.id, tenant]));
  const leases = repo.allLeases();
  const spaces = repo.allSpaces();
  const properties = repo.listProperties();
  const entities = repo.listEntities();

  const leasesBySpace = new Map<string, HierarchyLease[]>();
  for (const lease of leases) {
    const tenant = tenants.get(lease.tenantId);
    const item: HierarchyLease = {
      id: lease.id,
      tenantId: lease.tenantId,
      tenantName: tenant?.name ?? "",
      status: lease.status,
      startDate: lease.startDate,
      endDate: lease.endDate,
    };
    for (const spaceId of lease.spaceIds) {
      const list = leasesBySpace.get(spaceId) ?? [];
      list.push(item);
      leasesBySpace.set(spaceId, list);
    }
  }

  const nodes = new Map<string, HierarchySpace>();
  for (const space of spaces) {
    nodes.set(space.id, {
      id: space.id,
      propertyId: space.propertyId,
      parentSpaceId: space.parentSpaceId,
      name: space.name,
      description: space.description,
      spaceType: space.spaceType,
      status: space.status,
      effectiveFrom: space.effectiveFrom,
      effectiveTo: space.effectiveTo,
      isExclusive: space.isExclusive,
      leases: leasesBySpace.get(space.id) ?? [],
      children: [],
    });
  }

  const rootsByProperty = new Map<string, HierarchySpace[]>();
  for (const node of nodes.values()) {
    if (node.parentSpaceId && nodes.has(node.parentSpaceId)) {
      nodes.get(node.parentSpaceId)!.children.push(node);
    } else {
      const list = rootsByProperty.get(node.propertyId) ?? [];
      list.push(node);
      rootsByProperty.set(node.propertyId, list);
    }
  }

  const sortSpaces = (items: HierarchySpace[]): HierarchySpace[] => {
    items.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    for (const item of items) {
      sortSpaces(item.children);
    }
    return items;
  };

  return {
    entities: entities.map((entity) => ({
      id: entity.id,
      name: entity.name,
      properties: properties
        .filter((property) => property.entityId === entity.id)
        .map((property) => ({
          id: property.id,
          entityId: property.entityId,
          name: property.name,
          propertyType: property.propertyType,
          spaces: sortSpaces(rootsByProperty.get(property.id) ?? []),
        })),
    })),
  };
}
