import { api, query } from "../api.js";
import { el, field, option } from "../dom.js";
import { SPACE_TYPES } from "../format.js";
import { applyBasemap, createOfflineGridLayer } from "./basemap.js";
import {
  accessibleName,
  centreLabel,
  formatArea,
  latLngsToPolygon,
  polygonToLatLngs,
  propertyStyle,
  zoneStyle,
} from "./geojson.js";

let activeMap = null;

export async function renderMap(main) {
  if (activeMap) {
    activeMap.remove();
    activeMap = null;
  }
  const L = window.L;
  if (!L) {
    throw new Error("Map library failed to load.");
  }

  main.append(el("h1", { text: "Map" }));
  const errorBox = el("div", { id: "map-error" });
  const statusBox = el("p", { id: "map-status", className: "muted", role: "status" });
  const areaReadout = el("p", { id: "map-area", text: "Area: —" });
  main.append(errorBox, statusBox, areaReadout);

  const [config, entities, properties] = await Promise.all([
    api("/api/v1/map/config"),
    api("/api/v1/entities"),
    api("/api/v1/properties"),
  ]);

  const entitySelect = el("select", { id: "map-filter-entity" }, [option("", "All entities")]);
  for (const entity of entities) {
    entitySelect.append(option(entity.id, entity.name));
  }
  const propertySelect = el("select", { id: "map-filter-property" }, [option("", "All properties")]);
  for (const property of properties) {
    propertySelect.append(option(property.id, property.name));
  }
  const typeSelect = el("select", { id: "map-filter-space-type" }, [option("", "All space types")]);
  for (const type of SPACE_TYPES) {
    typeSelect.append(option(type, type));
  }
  const retiredToggle = el("input", { id: "map-filter-retired", type: "checkbox" });

  const streetBtn = el("button", { type: "button", text: "Street" });
  const satelliteBtn = el("button", { type: "button", text: "Satellite" });
  const offlineBtn = el("button", { type: "button", text: "Offline Grid" });
  if (!config.streetTileUrl) {
    streetBtn.disabled = true;
  }
  if (!config.satelliteTileUrl) {
    satelliteBtn.disabled = true;
  }

  const drawBtn = el("button", { type: "button", text: "Draw Polygon" });
  const finishBtn = el("button", { type: "button", text: "Finish" });
  const cancelBtn = el("button", { type: "button", text: "Cancel" });
  const editBtn = el("button", { type: "button", text: "Edit Vertices" });
  const saveBtn = el("button", { type: "button", text: "Save" });
  const splitBtn = el("button", { type: "button", text: "Split Polygon" });
  const attachBtn = el("button", { type: "button", text: "Attach Geometry" });

  const targetSelect = el("select", { id: "map-draw-target" }, [
    option("property", "Selected property boundary"),
    option("space", "Selected space"),
    option("new-space", "New space"),
  ]);
  const newSpaceName = el("input", { id: "map-new-space-name" });
  const splitDate = el("input", { id: "map-split-date", type: "date" });
  const child1Name = el("input", { id: "map-child-1-name" });
  const child1Desc = el("input", { id: "map-child-1-desc" });
  const child2Name = el("input", { id: "map-child-2-name" });
  const child2Desc = el("input", { id: "map-child-2-desc" });
  const submitSplit = el("button", { type: "button", text: "Submit" });

  const toolbar = el("div", { className: "map-toolbar panel" }, [
    el("div", { className: "row-actions", role: "group", "aria-label": "Basemap" }, [streetBtn, satelliteBtn, offlineBtn]),
    el("div", { className: "filter-bar" }, [
      field("map-filter-entity", "Entity", entitySelect),
      field("map-filter-property", "Property", propertySelect),
      field("map-filter-space-type", "Space Type", typeSelect),
      el("div", { className: "field" }, [
        el("label", { for: "map-filter-retired", text: "Show Retired Splits" }),
        retiredToggle,
      ]),
    ]),
    el("div", { className: "row-actions" }, [drawBtn, finishBtn, cancelBtn, editBtn, saveBtn, splitBtn, attachBtn]),
    field("map-draw-target", "Draw target", targetSelect),
    field("map-new-space-name", "New space name", newSpaceName),
    el("div", { className: "form-grid" }, [
      field("map-split-date", "Effective date", splitDate),
      field("map-child-1-name", "Child 1 Name", child1Name),
      field("map-child-1-desc", "Child 1 Description", child1Desc),
      field("map-child-2-name", "Child 2 Name", child2Name),
      field("map-child-2-desc", "Child 2 Description", child2Desc),
    ]),
    submitSplit,
  ]);

  const mapCanvas = el("div", { id: "map-canvas", className: "map-canvas", tabindex: "0", role: "application", "aria-label": "Property map" });
  const legend = el("section", { className: "panel map-legend" }, [
    el("h2", { text: "Legend" }),
    el("ul", {}, [
      el("li", { text: "OCCUPIED — solid outline" }),
      el("li", { text: "VACANT — dashed outline" }),
      el("li", { text: "RETIRED — dotted outline" }),
    ]),
  ]);
  const mappedList = el("section", { className: "panel" }, [el("h2", { text: "Mapped spaces" })]);
  const mappedItems = el("ul", { id: "mapped-space-list" });
  mappedList.append(mappedItems);
  const unmappedList = el("section", { className: "panel" }, [el("h2", { text: "Spaces without map geometry" })]);
  const unmappedItems = el("ul", { id: "unmapped-space-list" });
  unmappedList.append(unmappedItems);
  const detailPanel = el("section", { className: "panel", id: "map-detail", hidden: true });
  const chooser = el("dialog", { id: "agreement-chooser", "aria-labelledby": "chooser-title" });
  const sidebar = el("div", { className: "map-sidebar" }, [toolbar, detailPanel, legend, mappedList, unmappedList, chooser]);
  const layout = el("div", { className: "map-layout" }, [mapCanvas, sidebar]);
  main.append(layout);

  const map = L.map(mapCanvas, { zoomControl: true }).setView(config.defaultCenter, config.defaultZoom);
  activeMap = map;
  const offlineLayer = createOfflineGridLayer(L);
  const overlay = L.layerGroup().addTo(map);
  const draftLayer = L.layerGroup().addTo(map);

  const state = {
    fitted: false,
    features: null,
    selected: null,
    selectedKind: null,
    mode: "idle",
    draft: [],
    editLatLngs: [],
    cut: [],
    lastFocus: null,
    basemap: config.defaultBasemap,
  };

  function showError(error) {
    errorBox.replaceChildren();
    const message = error && error.message ? error.message : "Request failed.";
    errorBox.append(el("p", { className: "error", role: "alert", text: message }));
  }

  function clearError() {
    errorBox.replaceChildren();
  }

  function setBasemap(kind) {
    const fallback = () => {
      applyBasemap(map, L, "offline", config, offlineLayer, fallback);
      state.basemap = "offline";
      statusBox.textContent = "Basemap tiles unavailable — showing Offline Grid.";
    };
    statusBox.textContent = "";
    state.basemap = applyBasemap(map, L, kind, config, offlineLayer, fallback);
  }

  async function refreshArea(geometry) {
    if (!geometry) {
      areaReadout.textContent = "Area: —";
      return;
    }
    try {
      const area = await api("/api/v1/geometry/area", { method: "POST", body: { geometryGeoJson: geometry } });
      areaReadout.textContent = formatArea(area);
    } catch (error) {
      areaReadout.textContent = "Area: —";
      showError(error);
    }
  }

  function featureById(id) {
    return (state.features?.features || []).find((feature) => feature.properties.id === id) ?? null;
  }

  function unmappedById(id) {
    return (state.features?.unmappedSpaces || []).find((space) => space.id === id) ?? null;
  }

  function activeAgreements(props) {
    return (props.agreements || []).filter((item) => item.status === "active");
  }

  function openAgreements(props, source) {
    const active = activeAgreements(props);
    if (props.occupancyStatus === "retired" || active.length === 0) {
      showDetail(props);
      return;
    }
    if (active.length === 1) {
      location.hash = `#/agreements/${active[0].id}`;
      return;
    }
    openChooser(props, source);
  }

  function openChooser(props, source) {
    state.lastFocus = source;
    while (chooser.firstChild) {
      chooser.removeChild(chooser.firstChild);
    }
    const title = el("h2", { id: "chooser-title", text: "Choose agreement" });
    const list = el("ul");
    for (const agreement of activeAgreements(props)) {
      const button = el("button", {
        type: "button",
        text: `${agreement.tenantName} · ${agreement.status} · ${agreement.startDate} – ${agreement.endDate ?? "Open-ended"}`,
      });
      button.addEventListener("click", () => {
        chooser.close();
        location.hash = `#/agreements/${agreement.id}`;
      });
      list.append(el("li", {}, [button]));
    }
    const close = el("button", { type: "button", text: "Close" });
    close.addEventListener("click", () => chooser.close());
    chooser.append(title, list, close);
    chooser.addEventListener(
      "close",
      () => {
        const zone = document.querySelector(`[data-map-feature-id="${props.id}"]`);
        const target = zone || state.lastFocus;
        if (target && typeof target.focus === "function") {
          target.focus();
        }
      },
      { once: true },
    );
    chooser.showModal();
  }

  function showDetail(props) {
    detailPanel.hidden = false;
    while (detailPanel.firstChild) {
      detailPanel.removeChild(detailPanel.firstChild);
    }
    detailPanel.append(el("h2", { text: props.name }));
    detailPanel.append(el("p", { text: `Type: ${props.spaceType}` }));
    detailPanel.append(el("p", { text: props.description || "No description" }));
    detailPanel.append(el("p", { text: formatArea(props) }));
    detailPanel.append(el("p", { text: `Status: ${props.statusLabel}` }));
    if (props.occupancyStatus === "retired") {
      detailPanel.append(el("p", { text: `Effective from: ${props.effectiveFrom ?? "—"}` }));
      detailPanel.append(el("p", { text: `Effective to: ${props.effectiveTo ?? "—"}` }));
      const history = props.agreements || [];
      if (!history.length) {
        detailPanel.append(el("p", { text: "No historical agreements." }));
      } else {
        const list = el("ul");
        for (const agreement of history) {
          list.append(
            el("li", {}, [
              el("a", {
                href: `#/agreements/${agreement.id}`,
                text: `${agreement.tenantName} · ${agreement.startDate}`,
              }),
            ]),
          );
        }
        detailPanel.append(list);
      }
    } else {
      detailPanel.append(el("p", {}, [el("a", { href: "#/hierarchy", text: "Create lease" })]));
      const edit = el("button", { type: "button", text: "Edit Vertices" });
      const split = el("button", { type: "button", text: "Split Polygon" });
      edit.addEventListener("click", () => startEdit());
      split.addEventListener("click", () => startSplit());
      detailPanel.append(el("div", { className: "row-actions" }, [edit, split]));
    }
  }

  function bindLayerA11y(layer, props, feature) {
    const apply = () => {
      const path = layer.getElement && layer.getElement();
      if (!path) {
        return;
      }
      path.setAttribute("tabindex", "0");
      path.setAttribute("role", "button");
      path.setAttribute("aria-label", accessibleName(props));
      path.setAttribute("data-map-feature-id", props.id);
      path.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          selectFeature(feature, path);
          if (props.featureType === "space") {
            openAgreements(props, path);
          }
        }
      });
    };
    layer.on("add", apply);
    apply();
  }

  function selectFeature(feature, source) {
    state.selected = feature;
    state.selectedKind = feature.properties.featureType;
    state.lastFocus = source ?? state.lastFocus;
    drawFeatures(false);
  }

  function drawFeatures(fit = false) {
    overlay.clearLayers();
    if (!state.features) {
      return;
    }
    for (const feature of state.features.features) {
      const props = feature.properties;
      const selected = state.selected && state.selected.properties.id === props.id;
      if (feature.geometry.type === "Point") {
        const marker = L.circleMarker([feature.geometry.coordinates[1], feature.geometry.coordinates[0]], {
          radius: 7,
          ...propertyStyle(),
        });
        marker.bindTooltip(props.name, { permanent: true, direction: "top" });
        marker.addTo(overlay);
        continue;
      }
      const layer = L.geoJSON(feature, {
        style: props.featureType === "property" ? propertyStyle() : zoneStyle(props.occupancyStatus, selected),
      });
      layer.eachLayer((child) => {
        const label = props.featureType === "property" ? props.name : `${props.name} · ${centreLabel(props)}`;
        child.bindTooltip(label, {
          permanent: props.featureType === "space",
          direction: "center",
          className: "map-zone-label",
        });
        child.on("click", (event) => {
          if (state.mode !== "idle") {
            return;
          }
          L.DomEvent.stopPropagation(event);
          selectFeature(feature, child.getElement && child.getElement());
          if (props.featureType === "space") {
            openAgreements(props, child.getElement && child.getElement());
          } else {
            showDetail({
              ...props,
              statusLabel: "PROPERTY",
              occupancyStatus: "vacant",
              description: "Property boundary",
            });
          }
        });
        bindLayerA11y(child, props, feature);
      });
      layer.addTo(overlay);
    }
    if (fit || !state.fitted) {
      try {
        const bounds = overlay.getBounds && overlay.getBounds();
        if (bounds && bounds.isValid()) {
          map.fitBounds(bounds.pad(0.15));
          state.fitted = true;
        }
      } catch {
        // keep current view
      }
    }
  }

  function renderLists() {
    mappedItems.replaceChildren();
    unmappedItems.replaceChildren();
    const mapped = (state.features?.features || []).filter((feature) => feature.properties.featureType === "space");
    if (!mapped.length) {
      mappedItems.append(el("li", { text: "No mapped spaces for these filters." }));
    }
    for (const feature of mapped) {
      const props = feature.properties;
      const button = el("button", { type: "button", text: `${props.name} · ${centreLabel(props)}` });
      button.addEventListener("click", () => {
        selectFeature(feature, button);
        openAgreements(props, button);
      });
      mappedItems.append(el("li", {}, [button]));
    }
    const unmapped = state.features?.unmappedSpaces || [];
    if (!unmapped.length) {
      unmappedItems.append(el("li", { text: "None" }));
    }
    for (const space of unmapped) {
      const item = el("li");
      const open = el("button", {
        type: "button",
        text: `${space.name} · ${space.spaceType} · ${space.statusLabel}`,
      });
      open.addEventListener("click", () => openAgreements(space, open));
      const attach = el("button", { type: "button", text: "Attach Geometry" });
      attach.addEventListener("click", () => {
        state.selected = { properties: space, geometry: null };
        state.selectedKind = "space";
        startAttach();
      });
      item.append(open, document.createTextNode(" "), attach);
      unmappedItems.append(item);
    }
  }

  async function loadFeatures() {
    clearError();
    state.fitted = false;
    state.features = await api(
      `/api/v1/map/features${query({
        entityId: entitySelect.value,
        propertyId: propertySelect.value,
        spaceType: typeSelect.value,
        includeRetired: retiredToggle.checked ? "true" : "false",
      })}`,
    );
    drawFeatures();
    renderLists();
  }

  function resetDraft() {
    clearError();
    state.mode = "idle";
    state.draft = [];
    state.editLatLngs = [];
    state.cut = [];
    draftLayer.clearLayers();
    areaReadout.textContent = "Area: —";
  }

  function redrawDraft() {
    draftLayer.clearLayers();
    if (state.draft.length) {
      const latlngs = state.draft.map((point) => [point.lat, point.lng]);
      const stroke = getComputedStyle(document.documentElement).getPropertyValue("--map-draft-stroke").trim() || "#0b4f8a";
      if (state.draft.length >= 3) {
        L.polygon(latlngs, { color: stroke, weight: 2, fillOpacity: 0.15 }).addTo(draftLayer);
      } else {
        L.polyline(latlngs, { color: stroke }).addTo(draftLayer);
      }
      for (const point of state.draft) {
        L.circleMarker([point.lat, point.lng], { radius: 5 }).addTo(draftLayer);
      }
    }
    if (state.cut.length) {
      L.polyline(
        state.cut.map((point) => [point.lat, point.lng]),
        { color: getComputedStyle(document.documentElement).getPropertyValue("--map-cut-stroke").trim() || "#9b1c1c" },
      ).addTo(draftLayer);
    }
  }

  function startDraw() {
    resetDraft();
    state.mode = "draw";
    statusBox.textContent = "Click vertices on the map, then Finish.";
  }

  function startAttach() {
    if (!state.selected || state.selectedKind !== "space") {
      showError({ message: "Select a space without map geometry first." });
      return;
    }
    resetDraft();
    state.mode = "attach";
    statusBox.textContent = "Draw a polygon for the selected verbal-only space, then Finish.";
  }

  function startEdit() {
    const feature = state.selected && state.selected.geometry ? state.selected : featureById(state.selected?.properties?.id);
    if (!feature || !feature.geometry || feature.geometry.type !== "Polygon") {
      showError({ message: "Select a mapped space or property to edit vertices." });
      return;
    }
    resetDraft();
    state.mode = "edit";
    state.selected = feature;
    state.editLatLngs = polygonToLatLngs(feature.geometry);
    for (const [index, point] of state.editLatLngs.entries()) {
      const marker = L.marker([point.lat, point.lng], { draggable: true, keyboard: true, title: `Vertex ${index + 1}` });
      marker.on("drag", async () => {
        const latlng = marker.getLatLng();
        state.editLatLngs[index] = { lat: latlng.lat, lng: latlng.lng };
        await refreshArea(latLngsToPolygon(state.editLatLngs));
      });
      marker.addTo(draftLayer);
    }
    refreshArea(latLngsToPolygon(state.editLatLngs));
    statusBox.textContent = "Drag vertices, then Save. Cancel restores the previous shape.";
  }

  function startSplit() {
    const feature = state.selected && state.selected.geometry ? state.selected : featureById(state.selected?.properties?.id);
    if (!feature || feature.properties.featureType !== "space" || !feature.geometry) {
      showError({ message: "Select a mapped space to split." });
      return;
    }
    resetDraft();
    state.mode = "split";
    state.selected = feature;
    statusBox.textContent = "Click two points to draw a cut line.";
  }

  async function finishDraft() {
    clearError();
    try {
      if (state.mode === "draw" || state.mode === "attach") {
        if (state.draft.length < 3) {
          throw new Error("A polygon needs at least three vertices.");
        }
        const geometryGeoJson = latLngsToPolygon(state.draft);
        await refreshArea(geometryGeoJson);
        if (state.mode === "attach") {
          await api(`/api/v1/spaces/${state.selected.properties.id}/geometry`, {
            method: "PUT",
            body: { geometryGeoJson },
          });
        } else if (targetSelect.value === "property") {
          const propertyId = propertySelect.value || state.selected?.properties?.propertyId;
          if (!propertyId) {
            throw new Error("Select a property before attaching a boundary.");
          }
          await api(`/api/v1/properties/${propertyId}/geometry`, {
            method: "PUT",
            body: { geometryGeoJson },
          });
        } else if (targetSelect.value === "space") {
          const spaceId = state.selected?.properties?.featureType === "space" ? state.selected.properties.id : null;
          if (!spaceId) {
            throw new Error("Select a space to update.");
          }
          await api(`/api/v1/spaces/${spaceId}/geometry`, { method: "PUT", body: { geometryGeoJson } });
        } else {
          const propertyId = propertySelect.value;
          if (!propertyId) {
            throw new Error("Select a property before creating a space.");
          }
          if (!newSpaceName.value.trim()) {
            throw new Error("New space name is required.");
          }
          const created = await api("/api/v1/spaces", {
            method: "POST",
            body: { propertyId, name: newSpaceName.value.trim() },
          });
          await api(`/api/v1/spaces/${created.id}/geometry`, { method: "PUT", body: { geometryGeoJson } });
        }
        resetDraft();
        await loadFeatures();
      }
    } catch (error) {
      showError(error);
    }
  }

  async function saveEdit() {
    clearError();
    try {
      const geometryGeoJson = latLngsToPolygon(state.editLatLngs);
      if (state.selected.properties.featureType === "property") {
        await api(`/api/v1/properties/${state.selected.properties.id}/geometry`, {
          method: "PUT",
          body: { geometryGeoJson },
        });
      } else {
        await api(`/api/v1/spaces/${state.selected.properties.id}/geometry`, {
          method: "PUT",
          body: { geometryGeoJson },
        });
      }
      resetDraft();
      await loadFeatures();
    } catch (error) {
      showError(error);
    }
  }

  async function previewSplit() {
    if (state.cut.length !== 2 || !state.selected?.geometry) {
      return;
    }
    const cutLine = {
      type: "LineString",
      coordinates: state.cut.map((point) => [point.lng, point.lat]),
    };
    try {
      const preview = await api("/api/v1/geometry/split-preview", {
        method: "POST",
        body: { geometryGeoJson: state.selected.geometry, cutLine },
      });
      draftLayer.clearLayers();
      for (const polygon of preview.polygons) {
        L.geoJSON(polygon, { style: { dashArray: "4 4", weight: 2 } }).addTo(draftLayer);
      }
      areaReadout.textContent = `${formatArea(preview.areas[0])} | ${formatArea(preview.areas[1])}`;
    } catch (error) {
      showError(error);
    }
  }

  async function submitSplitForm() {
    clearError();
    try {
      if (!state.selected || state.cut.length !== 2) {
        throw new Error("Draw a 2-point cut line first.");
      }
      await api(`/api/v1/spaces/${state.selected.properties.id}/split`, {
        method: "POST",
        body: {
          effectiveDate: splitDate.value,
          cutLine: { type: "LineString", coordinates: state.cut.map((point) => [point.lng, point.lat]) },
          children: [
            { name: child1Name.value, description: child1Desc.value },
            { name: child2Name.value, description: child2Desc.value },
          ],
        },
      });
      resetDraft();
      await loadFeatures();
    } catch (error) {
      showError(error);
    }
  }

  map.on("click", async (event) => {
    if (state.mode === "draw" || state.mode === "attach") {
      state.draft.push({ lat: event.latlng.lat, lng: event.latlng.lng });
      redrawDraft();
      if (state.draft.length >= 3) {
        await refreshArea(latLngsToPolygon(state.draft));
      }
    } else if (state.mode === "split") {
      if (state.cut.length < 2) {
        state.cut.push({ lat: event.latlng.lat, lng: event.latlng.lng });
        redrawDraft();
        await previewSplit();
      }
    }
  });

  streetBtn.addEventListener("click", () => setBasemap("street"));
  satelliteBtn.addEventListener("click", () => setBasemap("satellite"));
  offlineBtn.addEventListener("click", () => setBasemap("offline"));
  drawBtn.addEventListener("click", startDraw);
  finishBtn.addEventListener("click", finishDraft);
  cancelBtn.addEventListener("click", () => {
    resetDraft();
    state.selected = null;
    state.selectedKind = null;
    detailPanel.hidden = true;
    drawFeatures();
    statusBox.textContent = "";
  });
  editBtn.addEventListener("click", startEdit);
  saveBtn.addEventListener("click", saveEdit);
  splitBtn.addEventListener("click", startSplit);
  attachBtn.addEventListener("click", startAttach);
  submitSplit.addEventListener("click", submitSplitForm);
  entitySelect.addEventListener("change", loadFeatures);
  propertySelect.addEventListener("change", loadFeatures);
  typeSelect.addEventListener("change", loadFeatures);
  retiredToggle.addEventListener("change", loadFeatures);

  setBasemap(config.defaultBasemap === "street" || config.defaultBasemap === "satellite" ? config.defaultBasemap : "offline");
  await loadFeatures();
  setTimeout(() => map.invalidateSize(), 0);

  function restyleMap() {
    offlineLayer.redraw();
    drawFeatures(false);
    redrawDraft();
  }
  const themeSelect = document.getElementById("theme-select");
  const themeLink = document.getElementById("theme-stylesheet");
  themeSelect?.addEventListener("change", () => {
    themeLink?.addEventListener("load", restyleMap, { once: true });
    window.setTimeout(restyleMap, 50);
  });
  themeLink?.addEventListener("load", restyleMap);
}
