// Cascading Ghana > Region > City/Town > Area location selector.
// Fetches GET /api/locations once per page load (60 s timeout for Render cold
// starts) and falls back to plain text inputs if the request fails.

import { API_BASE, REQUEST_TIMEOUT_MS } from "./config.js";
import { h } from "./ui.js";

const OTHER = "__other__";
let treePromise = null;

/** Fetch the location tree from the public API; resolves to null on failure. */
export function getLocations() {
  if (treePromise) return treePromise;
  treePromise = (async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(`${API_BASE}/api/locations`, {
        headers: { Accept: "application/json" },
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data || !Array.isArray(data.children) || !data.children.length) {
        throw new Error("Invalid location tree");
      }
      return data;
    } catch {
      treePromise = null;
      return null;
    } finally {
      clearTimeout(timer);
    }
  })();
  return treePromise;
}

function makeControl({ label, name, required = true, optional = false, hint = null, placeholder = "", otherLabel }) {
  const selectId = `f-${name}`;
  const inputId = `f-${name}-other`;
  const labelEl = h("label", { for: selectId }, label, optional ? h("span", { class: "optional" }, " (optional)") : null);
  const select = h("select", { id: selectId });
  const input = h("input", {
    id: inputId,
    type: "text",
    maxlength: 80,
    placeholder,
    "aria-label": otherLabel || label,
    hidden: true,
  });
  const el = h(
    "div",
    { class: "form-field" },
    labelEl,
    select,
    input,
    hint ? h("span", { class: "hint" }, hint) : null,
    h("span", { class: "field-error", "data-error-for": name })
  );
  return { name, required, el, labelEl, select, input };
}

function setMode(ctrl, mode, options = [], { placeholder = "Choose…", disabled = false, allowOther = true } = {}) {
  const { name, required, labelEl, select, input } = ctrl;
  if (mode === "select" || mode === "other") {
    select.replaceChildren(
      h("option", { value: "" }, placeholder),
      options.map((o) => h("option", { value: o }, o)),
      allowOther && !disabled ? h("option", { value: OTHER }, "Other") : null
    );
    select.disabled = disabled;
    select.hidden = false;
    labelEl.setAttribute("for", select.id);
  } else {
    select.hidden = true;
    select.disabled = true;
  }

  const showInput = mode === "other" || mode === "text";
  input.hidden = !showInput;
  input.classList.toggle("loc-other", mode === "other");

  // Keep `name` on whichever control carries the submitted value so form.elements[name] works.
  if (showInput) {
    select.removeAttribute("name");
    select.removeAttribute("required");
    input.setAttribute("name", name);
    if (required) input.setAttribute("required", "");
    else input.removeAttribute("required");
    if (mode === "text") labelEl.setAttribute("for", input.id);
  } else {
    input.removeAttribute("name");
    input.removeAttribute("required");
    select.setAttribute("name", name);
    if (required) select.setAttribute("required", "");
    else select.removeAttribute("required");
  }
}

/**
 * Build Region, City/Town, and Area form fields backed by GET /api/locations.
 * Pass `tree` when already loaded (e.g. `undefined` to fetch automatically,
 * or `null` to force text-box fallback).
 */
export function createLocationFields({ tree, initial = {}, regionHint = null, areaHint = null } = {}) {
  const region = makeControl({
    label: "Region",
    name: "region",
    required: true,
    hint: regionHint,
    placeholder: "Enter region",
    otherLabel: "Other region",
  });
  const city = makeControl({
    label: "City / town",
    name: "city",
    required: true,
    placeholder: "Enter city or town",
    otherLabel: "Other city or town",
  });
  const area = makeControl({
    label: "Area",
    name: "area",
    required: false,
    optional: true,
    hint: areaHint,
    placeholder: "e.g. Neighborhood or estate",
    otherLabel: "Other area",
  });

  let activeTree = null;
  const regions = () => activeTree?.children || [];
  const findRegion = (name) => regions().find((r) => r.name === name) || null;
  const findCity = (rNode, name) => rNode?.children?.find((c) => c.name === name) || null;

  function syncArea(reset) {
    if (reset) area.input.value = "";
    if (!activeTree) {
      setMode(area, "text");
      return;
    }
    const rVal = region.select.value;
    if (!rVal) {
      setMode(area, "select", [], { placeholder: "Choose a city/town first…", disabled: true, allowOther: false });
      return;
    }
    if (rVal === OTHER) {
      setMode(area, "text");
      return;
    }
    const rNode = findRegion(rVal);
    if (!rNode?.children?.length || city.select.value === OTHER) {
      setMode(area, "text");
      return;
    }
    const cVal = city.select.value;
    if (!cVal) {
      setMode(area, "select", [], { placeholder: "Choose a city/town first…", disabled: true, allowOther: false });
      return;
    }
    const cNode = findCity(rNode, cVal);
    const areaNames = (cNode?.children || []).map((a) => a.name);
    if (areaNames.length) {
      setMode(area, "select", areaNames, { placeholder: "Choose… (optional)" });
    } else {
      setMode(area, "text");
    }
  }

  function syncCity(reset) {
    if (reset) city.input.value = "";
    if (!activeTree) {
      setMode(city, "text");
      syncArea(reset);
      return;
    }
    const rVal = region.select.value;
    if (!rVal) {
      setMode(city, "select", [], { placeholder: "Choose a region first…", disabled: true, allowOther: false });
      syncArea(reset);
      return;
    }
    if (rVal === OTHER) {
      setMode(city, "text");
      syncArea(reset);
      return;
    }
    const rNode = findRegion(rVal);
    const cityNames = (rNode?.children || []).map((c) => c.name);
    if (cityNames.length) {
      setMode(city, "select", cityNames, { placeholder: "Choose…" });
    } else {
      setMode(city, "text");
    }
    syncArea(reset);
  }

  region.select.addEventListener("change", () => {
    const val = region.select.value;
    if (val === OTHER) {
      setMode(region, "other", regions().map((r) => r.name));
      region.select.value = OTHER;
      region.input.focus();
    } else {
      region.input.value = "";
      setMode(region, "select", regions().map((r) => r.name));
      region.select.value = val;
    }
    city.select.value = "";
    area.select.value = "";
    syncCity(true);
  });

  city.select.addEventListener("change", () => {
    const rNode = findRegion(region.select.value);
    const cityNames = (rNode?.children || []).map((c) => c.name);
    const val = city.select.value;
    if (val === OTHER) {
      setMode(city, "other", cityNames);
      city.select.value = OTHER;
      city.input.focus();
    } else {
      city.input.value = "";
      setMode(city, "select", cityNames);
      city.select.value = val;
    }
    area.select.value = "";
    syncArea(true);
  });

  area.select.addEventListener("change", () => {
    const rNode = findRegion(region.select.value);
    const cNode = findCity(rNode, city.select.value);
    const areaNames = (cNode?.children || []).map((a) => a.name);
    const val = area.select.value;
    if (val === OTHER) {
      setMode(area, "other", areaNames, { placeholder: "Choose… (optional)" });
      area.select.value = OTHER;
      area.input.focus();
    } else {
      area.input.value = "";
      setMode(area, "select", areaNames, { placeholder: "Choose… (optional)" });
      area.select.value = val;
    }
  });

  function applyTree(loadedTree, init = {}) {
    activeTree = loadedTree;
    if (!activeTree) {
      setMode(region, "text");
      setMode(city, "text");
      setMode(area, "text");
      region.input.value = init.region || "";
      city.input.value = init.city || "";
      area.input.value = init.area || "";
      return;
    }

    const regionNames = regions().map((r) => r.name);
    const rNode = init.region ? findRegion(init.region) : null;
    if (!init.region || rNode) {
      setMode(region, "select", regionNames);
      region.select.value = rNode ? rNode.name : "";
    } else {
      setMode(region, "other", regionNames);
      region.select.value = OTHER;
      region.input.value = init.region;
    }

    syncCity(false);
    if (rNode?.children?.length && init.city) {
      const cNode = findCity(rNode, init.city);
      const cityNames = rNode.children.map((c) => c.name);
      if (cNode) {
        setMode(city, "select", cityNames);
        city.select.value = cNode.name;
      } else {
        setMode(city, "other", cityNames);
        city.select.value = OTHER;
        city.input.value = init.city;
      }
      syncArea(false);
      if (cNode?.children?.length && init.area) {
        const areaNames = cNode.children.map((a) => a.name);
        const aNode = cNode.children.find((a) => a.name === init.area);
        if (aNode) {
          setMode(area, "select", areaNames, { placeholder: "Choose… (optional)" });
          area.select.value = aNode.name;
        } else {
          setMode(area, "other", areaNames, { placeholder: "Choose… (optional)" });
          area.select.value = OTHER;
          area.input.value = init.area;
        }
      } else if (!cNode?.children?.length) {
        area.input.value = init.area || "";
      }
    } else {
      city.input.value = init.city || "";
      area.input.value = init.area || "";
    }
  }

  if (tree !== undefined) {
    applyTree(tree, initial);
  } else {
    setMode(region, "select", [], { placeholder: "Loading regions…", disabled: true, allowOther: false });
    setMode(city, "select", [], { placeholder: "Choose a region first…", disabled: true, allowOther: false });
    setMode(area, "select", [], { placeholder: "Choose a city/town first…", disabled: true, allowOther: false });
    getLocations().then((loaded) => applyTree(loaded, initial));
  }

  return { fields: [region.el, city.el, area.el] };
}

export const locationRules = {
  region: (v) => (!v ? "Choose or enter your region." : v.length > 80 ? "Region is too long (max 80)." : ""),
  city: (v) => (!v ? "Please enter your city or town." : v.length > 80 ? "City is too long (max 80)." : ""),
  area: (v) => (v.length > 80 ? "Area is too long (max 80)." : ""),
};

export const locationValues = (f) => ({
  region: f.region.value.trim(),
  city: f.city.value.trim(),
  area: f.area.value.trim() || null,
});
