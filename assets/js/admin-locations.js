(function () {
  'use strict';

  var dataElement = document.getElementById('locationsData');
  var LOCATIONS = {};

  if (dataElement) {
    try {
      LOCATIONS = JSON.parse(dataElement.textContent);
    } catch (err) {
      console.error('Could not read location data', err);
    }
  }

  var locationForm = document.getElementById('locationForm');
  if (!locationForm) return;

  function setLocationStatus(message, type) {
    var status = document.getElementById('locationStatus');
    status.textContent = message;
    status.className = 'adm-location-status' + (type ? ' is-' + type : '');
    status.hidden = !message;
  }

  function notifySuccess(message) {
    setLocationStatus(message, 'success');
    if (window.alertify) alertify.success(message);
  }

  function notifyError(message) {
    setLocationStatus(message, 'error');
    if (window.alertify) alertify.error(message);
  }

  function resetLocationForm() {
    locationForm.reset();
    locationForm.elements.originalId.value = '';
    document.getElementById('formTitle').textContent = 'Add a location';
    document.getElementById('locSubmit').textContent = 'Add location';
    document.getElementById('locCancel').hidden = true;
    setLocationStatus('', '');
  }

  function editLocation(id) {
    var location = LOCATIONS[id];
    if (!location) return;

    locationForm.elements.originalId.value = id;
    locationForm.elements.id.value = id;
    locationForm.elements.name.value = location.name || '';
    locationForm.elements.city.value = location.city || '';
    locationForm.elements.ISO.value = String(location.ISO || '').toLowerCase();
    locationForm.elements.package.value = Array.isArray(location.package) ? '__keep__' : (location.package || '');

    document.getElementById('formTitle').textContent = 'Edit location ' + id;
    document.getElementById('locSubmit').textContent = 'Save changes';
    document.getElementById('locCancel').hidden = false;
    setLocationStatus('', '');
    locationForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
    locationForm.elements.name.focus({ preventScroll: true });
  }

  async function postLocation(url, payload, successMessage) {
    var response;
    try {
      response = await fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify(payload)
      });
    } catch (err) {
      console.error('Location request failed', err);
      notifyError('Could not reach the server. ' + (err && err.message ? err.message : ''));
      return;
    }

    var raw = '';
    try {
      raw = await response.text();
    } catch (err) {
      raw = '';
    }

    var data = {};
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch (err) {
      data = {};
    }

    if (!response.ok || data.status !== 'success') {
      var message = data.message || raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
      if (!message) message = 'The request failed with status ' + response.status + '.';
      console.error('Location request failed', response.status, raw);
      notifyError(message);
      return;
    }

    notifySuccess(data.message || successMessage);
    setTimeout(function () { window.location.reload(); }, 900);
  }

  function saveLocation() {
    var submit = document.getElementById('locSubmit');
    submit.disabled = true;
    setLocationStatus('Saving location...', '');

    postLocation('/admin/locations/save', {
      originalId: locationForm.elements.originalId.value,
      id: locationForm.elements.id.value,
      name: locationForm.elements.name.value,
      city: locationForm.elements.city.value,
      ISO: locationForm.elements.ISO.value,
      package: locationForm.elements.package.value
    }, 'Location saved.').finally(function () {
      submit.disabled = false;
    });
  }

  async function deleteLocation(id) {
    var location = LOCATIONS[id];
    var name = location && location.name ? location.name : ('location ' + id);
    var confirmed = window.LN
      ? await window.LN.confirm({
          title: 'Delete location',
          message: 'Delete "' + name + '"? Users will no longer be able to deploy there.',
          confirmText: 'Delete',
          danger: true
        })
      : window.confirm('Delete "' + name + '"? Users will no longer be able to deploy there.');
    if (!confirmed) return;

    setLocationStatus('Deleting location...', '');
    postLocation('/admin/locations/delete', { id: id }, 'Location deleted.');
  }

  locationForm.addEventListener('submit', function (event) {
    event.preventDefault();
    saveLocation();
  });

  var cancelButton = document.getElementById('locCancel');
  if (cancelButton) {
    cancelButton.addEventListener('click', resetLocationForm);
  }

  document.querySelectorAll('[data-location-action]').forEach(function (button) {
    button.addEventListener('click', function () {
      var id = button.getAttribute('data-location-id');
      if (button.getAttribute('data-location-action') === 'edit') {
        editLocation(id);
      } else {
        deleteLocation(id);
      }
    });
  });

  window.saveLocation = saveLocation;
  window.editLocation = editLocation;
  window.deleteLocation = deleteLocation;
  window.resetLocationForm = resetLocationForm;
})();
