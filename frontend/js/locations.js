// Cascading Ghana > Region > City/Town > Area location selector.
// Fetches GET /api/locations (public, no token; 60 s timeout for Render cold
// starts). Region and City/Town must be chosen from the API tree (City/Town
// uses a searchable combobox); Area is a free-text input with datalist
// suggestions from the chosen city's children.

import { API_BASE, REQUEST_TIMEOUT_MS } from './config.js';
import { h } from './ui.js';

let treePromise = null;
let uid = 0;

/** Fetch the location tree from the public API; resolves to null on failure. */
export function getLocations() {
  if (treePromise) return treePromise;
  treePromise = (async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(`${API_BASE}/api/locations`, {
        headers: { Accept: 'application/json' },
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();
      const data = payload?.data ?? payload;
      if (!data || !Array.isArray(data.children) || !data.children.length) {
        throw new Error('Invalid location tree');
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

function norm(s) {
  return String(s ?? '')
    .trim()
    .toLowerCase();
}

function matchExact(list, value) {
  const q = norm(value);
  if (!q) return null;
  return list.find((item) => norm(item) === q) || null;
}

function filterCities(list, query) {
  const q = norm(query);
  if (!q) return list;
  const starts = [];
  const contains = [];
  for (const name of list) {
    const lower = name.toLowerCase();
    if (lower.startsWith(q)) starts.push(name);
    else if (lower.includes(q)) contains.push(name);
  }
  return [...starts, ...contains];
}

/**
 * Build Region (select), City/Town (searchable combobox), and Area (text input
 * with datalist suggestions) form fields backed by GET /api/locations.
 *
 * Options:
 * - `tree`: preloaded tree (or omit to fetch automatically)
 * - `initial`: `{ region, city, area }` for profile editing
 * - `allowLegacy`: when true (profile edit), keeps unlisted legacy locations
 *   non-blocking until the user edits location, asking them to reselect both.
 */
export function createLocationFields({
  tree,
  initial = {},
  regionHint = null,
  areaHint = null,
  allowLegacy = false,
} = {}) {
  const idSuffix = ++uid;
  const areaListId = `f-area-list-${idSuffix}`;
  const cityListId = `f-city-list-${idSuffix}`;

  // --- Region ---
  const regionLabel = h('label', { for: 'f-region' }, 'Region');
  const regionSelect = h('select', {
    id: 'f-region',
    name: 'region',
    required: true,
  });
  const regionInput = h('input', {
    id: 'f-region-fallback',
    type: 'text',
    maxlength: 80,
    placeholder: 'Enter region',
    hidden: true,
  });
  const regionHintEl = h(
    'span',
    { class: 'hint', hidden: !regionHint },
    regionHint || '',
  );
  const regionField = h(
    'div',
    { class: 'form-field' },
    regionLabel,
    regionSelect,
    regionInput,
    regionHintEl,
    h('span', { class: 'field-error', 'data-error-for': 'region' }),
  );

  // --- City / town (searchable combobox) ---
  const cityInput = h('input', {
    id: 'f-city',
    name: 'city',
    type: 'text',
    class: 'combo-input',
    autocomplete: 'off',
    role: 'combobox',
    'aria-autocomplete': 'list',
    'aria-expanded': 'false',
    'aria-controls': cityListId,
    placeholder: 'Choose a region first…',
    disabled: true,
    required: true,
  });
  const cityList = h('ul', {
    id: cityListId,
    class: 'combo-list',
    role: 'listbox',
    hidden: true,
  });
  const cityToggle = h('button', {
    type: 'button',
    class: 'combo-toggle',
    tabindex: -1,
    'aria-label': 'Toggle city list',
    disabled: true,
  });
  const cityWrap = h(
    'div',
    { class: 'combo' },
    cityInput,
    cityToggle,
    cityList,
  );
  const cityField = h(
    'div',
    { class: 'form-field' },
    h('label', { for: 'f-city' }, 'City / town'),
    cityWrap,
    h('span', { class: 'field-error', 'data-error-for': 'city' }),
  );

  // --- Area (optional text input with datalist suggestions) ---
  const areaDatalist = h('datalist', { id: areaListId });
  const areaInput = h('input', {
    id: 'f-area',
    name: 'area',
    type: 'text',
    maxlength: 80,
    list: areaListId,
    placeholder: 'e.g. Neighborhood or estate',
  });
  const areaField = h(
    'div',
    { class: 'form-field' },
    h(
      'label',
      { for: 'f-area' },
      'Area',
      h('span', { class: 'optional' }, ' (optional)'),
    ),
    areaInput,
    areaDatalist,
    areaHint ? h('span', { class: 'hint' }, areaHint) : null,
    h('span', { class: 'field-error', 'data-error-for': 'area' }),
  );

  // Legacy location banner (shown when an older account's region/city isn't in the tree)
  const legacyNote = h('p', { class: 'hint loc-legacy span-2', hidden: true });

  let activeTree = null;
  let availableCities = [];
  let visibleCities = [];
  let activeIdx = -1;
  let isOpen = false;
  let hasValidInitial = false;
  let savedInitial = {
    region: initial.region || '',
    city: initial.city || '',
    area: initial.area || '',
  };

  const regions = () => activeTree?.children || [];
  const findRegion = (name) => regions().find((r) => r.name === name) || null;
  const findCity = (rNode, name) => {
    const exact = matchExact(
      (rNode?.children || []).map((c) => c.name),
      name,
    );
    return exact ? rNode.children.find((c) => c.name === exact) || null : null;
  };

  function setFallbackMode(failed) {
    if (failed) {
      regionSelect.hidden = true;
      regionSelect.disabled = true;
      regionSelect.removeAttribute('name');
      regionSelect.removeAttribute('required');
      regionInput.hidden = false;
      regionInput.setAttribute('name', 'region');
      regionInput.setAttribute('required', '');
      regionLabel.setAttribute('for', regionInput.id);

      regionHintEl.replaceChildren(
        "Couldn't load the location list. ",
        h(
          'button',
          {
            type: 'button',
            class: 'link-btn',
            onclick: async () => {
              regionHintEl.textContent = 'Loading locations…';
              const reloaded = await getLocations();
              applyTree(reloaded, savedInitial);
            },
          },
          'Retry',
        ),
      );
      regionHintEl.hidden = false;

      cityInput.disabled = false;
      cityInput.placeholder = 'Enter city or town';
      cityToggle.hidden = true;
      closeList();
    } else {
      regionInput.hidden = true;
      regionInput.removeAttribute('name');
      regionInput.removeAttribute('required');
      regionSelect.hidden = false;
      regionSelect.disabled = false;
      regionSelect.setAttribute('name', 'region');
      regionSelect.setAttribute('required', '');
      regionLabel.setAttribute('for', regionSelect.id);
      if (regionHint) {
        regionHintEl.textContent = regionHint;
        regionHintEl.hidden = false;
      } else {
        regionHintEl.textContent = '';
        regionHintEl.hidden = true;
      }
      cityToggle.hidden = false;
    }
  }

  function closeList() {
    isOpen = false;
    activeIdx = -1;
    cityList.hidden = true;
    cityInput.setAttribute('aria-expanded', 'false');
  }

  function renderList(items) {
    visibleCities = items;
    activeIdx = -1;
    if (!items.length) {
      cityList.replaceChildren(
        h(
          'li',
          { class: 'combo-empty', role: 'presentation' },
          'No matching city or town',
        ),
      );
      return;
    }
    const current = matchExact(availableCities, cityInput.value);
    cityList.replaceChildren(
      ...items.map((name, i) =>
        h(
          'li',
          {
            class: `combo-opt${name === current ? ' is-selected' : ''}`,
            role: 'option',
            'aria-selected': String(name === current),
            'data-idx': String(i),
            onmousedown: (e) => {
              e.preventDefault();
              pickCity(name);
            },
          },
          name,
        ),
      ),
    );
  }

  function openList(query = '') {
    if (!activeTree || cityInput.disabled || !availableCities.length) return;
    renderList(filterCities(availableCities, query));
    isOpen = true;
    cityList.hidden = false;
    cityInput.setAttribute('aria-expanded', 'true');
  }

  function highlight(nextIdx) {
    const opts = [...cityList.querySelectorAll('.combo-opt')];
    if (!opts.length) return;
    activeIdx = (nextIdx + opts.length) % opts.length;
    opts.forEach((el, i) => el.classList.toggle('is-active', i === activeIdx));
    opts[activeIdx].scrollIntoView({ block: 'nearest' });
  }

  function syncAreaSuggestions() {
    const rNode = findRegion(regionSelect.value);
    const cNode = rNode ? findCity(rNode, cityInput.value) : null;
    const areaNames = (cNode?.children || []).map((a) => a.name);
    areaDatalist.replaceChildren(
      ...areaNames.map((a) => h('option', { value: a })),
    );
    areaInput.placeholder = areaNames.length
      ? 'Type or choose an area'
      : 'e.g. Neighborhood or estate';
  }

  function pickCity(name) {
    const prev = cityInput.value;
    cityInput.value = name;
    closeList();
    if (prev !== name) areaInput.value = '';
    syncAreaSuggestions();
    updateLegacyNotice();
  }

  function syncCitiesForRegion(reset) {
    if (reset) {
      cityInput.value = '';
      areaInput.value = '';
    }
    closeList();
    if (!activeTree) {
      availableCities = [];
      syncAreaSuggestions();
      return;
    }
    const rNode = findRegion(regionSelect.value);
    availableCities = (rNode?.children || []).map((c) => c.name);
    if (rNode && availableCities.length) {
      cityInput.disabled = false;
      cityToggle.disabled = false;
      cityInput.placeholder = 'Search or choose city / town…';
    } else {
      cityInput.disabled = true;
      cityToggle.disabled = true;
      cityInput.placeholder = 'Choose a region first…';
    }
    syncAreaSuggestions();
  }

  regionSelect.addEventListener('change', () => {
    syncCitiesForRegion(true);
    updateLegacyNotice();
  });

  cityInput.addEventListener('focus', () => {
    if (cityInput.disabled) return;
    // Show full list when focusing an already-selected city so the user can easily switch.
    const exact = matchExact(availableCities, cityInput.value);
    openList(exact ? '' : cityInput.value);
  });

  cityInput.addEventListener('input', () => {
    openList(cityInput.value);
    const exact = matchExact(availableCities, cityInput.value);
    if (!exact) areaDatalist.replaceChildren();
    else syncAreaSuggestions();
    updateLegacyNotice();
  });

  cityInput.addEventListener('keydown', (e) => {
    if (!isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      openList('');
      e.preventDefault();
      return;
    }
    if (!isOpen) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      highlight(activeIdx + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      highlight(activeIdx <= 0 ? visibleCities.length - 1 : activeIdx - 1);
    } else if (e.key === 'Enter') {
      if (activeIdx >= 0 && visibleCities[activeIdx]) {
        e.preventDefault();
        pickCity(visibleCities[activeIdx]);
      } else if (visibleCities.length === 1) {
        e.preventDefault();
        pickCity(visibleCities[0]);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeList();
    }
  });

  cityInput.addEventListener('blur', () => {
    closeList();
    const exact = matchExact(availableCities, cityInput.value);
    if (exact && exact !== cityInput.value) {
      cityInput.value = exact;
      syncAreaSuggestions();
    }
    updateLegacyNotice();
  });

  cityToggle.addEventListener('mousedown', (e) => {
    e.preventDefault();
    if (cityInput.disabled) return;
    if (isOpen) {
      closeList();
    } else {
      cityInput.focus();
      openList('');
    }
  });

  function updateLegacyNotice() {
    if (
      !allowLegacy ||
      !activeTree ||
      hasValidInitial ||
      (!savedInitial.region && !savedInitial.city)
    ) {
      legacyNote.hidden = true;
      return;
    }
    const rSel = regionSelect.value.trim();
    const cSel = matchExact(availableCities, cityInput.value);
    if (rSel && cSel) {
      legacyNote.hidden = true;
      return;
    }
    const savedText = [
      savedInitial.area,
      savedInitial.city,
      savedInitial.region,
    ]
      .filter(Boolean)
      .join(', ');
    legacyNote.textContent = `Saved location (${savedText}) isn't in the updated list. Leave it unchanged to save other details, or reselect both Region and City / town to update your location.`;
    legacyNote.hidden = false;
  }

  function applyTree(loadedTree, init = savedInitial) {
    activeTree = loadedTree;
    savedInitial = {
      region: init.region || '',
      city: init.city || '',
      area: init.area || '',
    };

    if (!activeTree) {
      hasValidInitial = false;
      setFallbackMode(true);
      regionInput.value = savedInitial.region;
      cityInput.value = savedInitial.city;
      areaInput.value = savedInitial.area;
      legacyNote.hidden = true;
      return;
    }

    setFallbackMode(false);
    const regionNames = regions().map((r) => r.name);
    regionSelect.replaceChildren(
      h('option', { value: '' }, 'Choose…'),
      ...regionNames.map((name) => h('option', { value: name }, name)),
    );

    const rMatch = matchExact(regionNames, savedInitial.region);
    const rNode = rMatch ? findRegion(rMatch) : null;
    const cNode =
      rNode && savedInitial.city ? findCity(rNode, savedInitial.city) : null;
    hasValidInitial = Boolean(rNode && cNode);

    if (hasValidInitial) {
      regionSelect.value = rNode.name;
      syncCitiesForRegion(false);
      cityInput.value = cNode.name;
      areaInput.value = savedInitial.area;
      syncAreaSuggestions();
    } else if (allowLegacy && (savedInitial.region || savedInitial.city)) {
      // Older account with unlisted region or city: ask to reselect both without blocking other edits.
      regionSelect.value = '';
      syncCitiesForRegion(true);
      areaInput.value = savedInitial.area;
    } else {
      regionSelect.value = '';
      syncCitiesForRegion(true);
    }
    updateLegacyNotice();
  }

  let ready = Promise.resolve();
  if (tree !== undefined) {
    applyTree(tree, savedInitial);
  } else {
    regionSelect.replaceChildren(
      h('option', { value: '' }, 'Loading regions…'),
    );
    regionSelect.disabled = true;
    ready = getLocations().then((loaded) => applyTree(loaded, savedInitial));
  }

  function getRegionValue() {
    return (activeTree ? regionSelect.value : regionInput.value).trim();
  }

  function getCityValue() {
    if (!activeTree) return cityInput.value.trim();
    const exact = matchExact(availableCities, cityInput.value);
    if (exact) {
      cityInput.value = exact;
      return exact;
    }
    return cityInput.value.trim();
  }

  function getAreaValue() {
    return areaInput.value.trim();
  }

  function isLegacyUntouched() {
    return (
      allowLegacy &&
      activeTree &&
      !hasValidInitial &&
      !getRegionValue() &&
      !cityInput.value.trim() &&
      getAreaValue() === savedInitial.area
    );
  }

  const rules = {
    region: (v) => {
      if (isLegacyUntouched()) return '';
      if (!v) return 'Choose your region.';
      if (v.length > 80) return 'Region is too long (max 80).';
      if (activeTree && !findRegion(v)) return 'Choose a region from the list.';
      return '';
    },
    city: (v) => {
      if (isLegacyUntouched()) return '';
      const rVal = getRegionValue();
      if (activeTree && !rVal) return '';
      if (!v) return 'Choose your city or town.';
      if (v.length > 80) return 'City is too long (max 80).';
      if (activeTree) {
        const exact = matchExact(availableCities, v);
        if (!exact) return 'Choose a city or town from the list.';
        cityInput.value = exact;
      }
      return '';
    },
    area: (v) => {
      if (isLegacyUntouched()) return '';
      if (v.length > 80) return 'Area is too long (max 80).';
      return '';
    },
  };

  function values() {
    return {
      region: getRegionValue(),
      city: getCityValue(),
      area: getAreaValue() || null,
    };
  }

  function diff() {
    if (isLegacyUntouched()) return {};
    const nextRegion = getRegionValue();
    const nextCity = getCityValue();
    const nextArea = getAreaValue();

    // Legacy account with unlisted region/city where user reselected location
    if (activeTree && !hasValidInitial) {
      const out = { region: nextRegion, city: nextCity };
      if (nextArea) out.area = nextArea;
      return out;
    }

    const regionChanged = nextRegion !== savedInitial.region;
    const cityChanged = nextCity !== savedInitial.city;
    const areaChanged = nextArea !== savedInitial.area;

    if (regionChanged) {
      const out = { region: nextRegion, city: nextCity };
      if (nextArea) out.area = nextArea;
      return out;
    }
    if (cityChanged) {
      const out = { city: nextCity };
      if (nextArea) out.area = nextArea;
      return out;
    }
    if (areaChanged) {
      return { area: nextArea || null };
    }
    return {};
  }

  function commitSaved(updated) {
    applyTree(activeTree, {
      region: updated.region,
      city: updated.city,
      area: updated.area,
    });
  }

  return {
    fields: allowLegacy
      ? [regionField, cityField, areaField, legacyNote]
      : [regionField, cityField, areaField],
    rules,
    values,
    diff,
    commitSaved,
    ready,
  };
}
