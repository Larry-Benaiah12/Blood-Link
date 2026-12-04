import { getPublic } from './api.js';
import { h, field, showAlert } from './ui.js';

let locationsPromise;

function readLocations(data) {
  const root = data?.data || data;
  const regions = root?.children;
  if (!Array.isArray(regions))
    throw new Error('The location list is unavailable.');
  return regions;
}

export function locationFields({ regionHint } = {}) {
  const region = field({
    label: 'Region',
    name: 'region',
    options: [],
    hint: regionHint,
  });
  const city = field({
    label: 'City / town',
    name: 'city',
    placeholder: 'Type to search cities and towns',
    list: 'location-city-options',
    disabled: true,
    hint: 'Choose a city or town from the suggestions.',
  });
  city.append(h('datalist', { id: 'location-city-options' }));
  const area = field({
    label: 'Area',
    name: 'area',
    required: false,
    optional: true,
    maxlength: 80,
    list: 'location-area-options',
    disabled: true,
    hint: 'Enter an area, or choose a suggestion.',
  });
  area.append(h('datalist', { id: 'location-area-options' }));
  return { fields: [region, city, area] };
}

export async function mountLocationFields(form, { alertEl, values = {} } = {}) {
  const region = form.elements.region;
  const city = form.elements.city;
  const area = form.elements.area;
  region.disabled = true;
  city.disabled = true;
  area.disabled = true;

  try {
    locationsPromise ||= getPublic('/api/locations')
      .then(readLocations)
      .catch((err) => {
        locationsPromise = null;
        throw err;
      });
    const regions = await locationsPromise;
    const regionNodes = regions.filter((item) => item?.name);
    let currentCities = [];
    region.replaceChildren(
      h('option', { value: '' }, 'Choose…'),
      ...regionNodes.map((item) =>
        h('option', { value: item.name }, item.name),
      ),
    );

    const populateCities = (regionName, selectedCity = '') => {
      const selectedRegion = regionNodes.find(
        (item) => item.name === regionName,
      );
      currentCities = (selectedRegion?.children || [])
        .filter((item) => item?.name)
        .map((item) => item.name);
      city
        .closest('.form-field')
        .querySelector('datalist')
        .replaceChildren(
          ...currentCities.map((name) => h('option', { value: name })),
        );
      city.disabled = !selectedRegion;
      city.value = currentCities.includes(selectedCity) ? selectedCity : '';
      populateAreas(city.value);
    };
    const populateAreas = (cityName) => {
      const selectedRegion = regionNodes.find(
        (item) => item.name === region.value,
      );
      const selectedCity = currentCities.includes(cityName)
        ? selectedRegion?.children?.find((item) => item?.name === cityName)
        : null;
      const datalist = area.closest('.form-field').querySelector('datalist');
      datalist.replaceChildren(
        ...(selectedCity?.children || [])
          .filter((item) => item?.name)
          .map((item) => h('option', { value: item.name })),
      );
      area.disabled = !cityName;
    };

    region.value = regionNodes.some((item) => item.name === values.region)
      ? values.region
      : '';
    populateCities(region.value, values.city || '');
    area.value = values.area || '';

    if ((values.region && !region.value) || (values.city && !city.value)) {
      region
        .closest('.form-field')
        .append(
          h(
            'span',
            { class: 'hint location-warning' },
            'Your saved region or city is no longer available. Reselect both to update your location.',
          ),
        );
    }

    region.addEventListener('change', () => {
      populateCities(region.value);
      area.value = '';
    });
    city.addEventListener('input', () => {
      area.value = '';
      populateAreas(city.value);
    });

    let baseline = { region: region.value, city: city.value, area: area.value };
    return {
      locationChanged: () =>
        region.value !== baseline.region || city.value !== baseline.city,
      cityRule: (value) =>
        currentCities.includes(value)
          ? ''
          : 'Choose a city or town from the suggestions.',
      areaChanged: () => area.value !== baseline.area,
      resetBaseline: () => {
        baseline = { region: region.value, city: city.value, area: area.value };
      },
    };
  } catch (err) {
    showAlert(
      alertEl,
      err.message || 'Could not load locations. Please try again.',
    );
    return null;
  } finally {
    region.disabled = false;
  }
}
