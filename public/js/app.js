import { clear } from "./dom.js";
import {
  renderAgreement,
  renderDashboard,
  renderExpenses,
  renderHierarchy,
  renderPayments,
  renderReminders,
  renderTenants,
} from "./views.js";
import { renderMap } from "./map/view.js";
import { appendAgreementDocuments, refreshNavBadge, renderDocuments } from "./documents/view.js";

const THEME_KEY = "sys.theme";

function applyTheme(theme) {
  const next = theme === "high-contrast" ? "high-contrast" : "default";
  const link = document.getElementById("theme-stylesheet");
  if (link) {
    link.setAttribute("href", next === "high-contrast" ? "/themes/high-contrast.css" : "/themes/default.css");
  }
  const select = document.getElementById("theme-select");
  if (select) {
    select.value = next;
  }
  localStorage.setItem(THEME_KEY, next);
}

function currentRoute() {
  const hash = location.hash.replace(/^#/, "") || "/dashboard";
  return hash.startsWith("/") ? hash : `/${hash}`;
}

async function render() {
  const main = document.getElementById("main");
  if (!main) {
    return;
  }
  clear(main);
  const route = currentRoute();
  await refreshNavBadge();
  try {
    if (route === "/dashboard" || route === "/") {
      await renderDashboard(main);
    } else if (route === "/hierarchy") {
      await renderHierarchy(main);
    } else if (route === "/map") {
      await renderMap(main);
    } else if (route === "/documents") {
      await renderDocuments(main);
    } else if (route === "/tenants") {
      await renderTenants(main);
    } else if (route === "/payments") {
      await renderPayments(main);
    } else if (route === "/expenses") {
      await renderExpenses(main);
    } else if (route === "/reminders") {
      await renderReminders(main);
    } else if (route.startsWith("/agreements/")) {
      const agreementId = decodeURIComponent(route.slice("/agreements/".length));
      await renderAgreement(main, agreementId);
      await appendAgreementDocuments(main, agreementId);
    } else {
      location.hash = "#/dashboard";
    }
  } catch (error) {
    const message = error && error.message ? error.message : "Unable to load this screen.";
    const alert = document.createElement("p");
    alert.className = "error";
    alert.setAttribute("role", "alert");
    alert.textContent = message;
    main.append(alert);
  }
}

function init() {
  const stored = localStorage.getItem(THEME_KEY);
  applyTheme(stored === "high-contrast" ? "high-contrast" : "default");
  const select = document.getElementById("theme-select");
  if (select) {
    select.addEventListener("change", () => {
      applyTheme(select.value);
    });
  }
  window.addEventListener("hashchange", render);
  if (!location.hash) {
    location.hash = "#/dashboard";
  } else {
    render();
  }
}

init();
