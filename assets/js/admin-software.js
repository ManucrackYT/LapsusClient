(function () {
  'use strict';

  var dataElement = document.getElementById('softwareData');
  var SOFTWARE = {};

  if (dataElement) {
    try {
      SOFTWARE = JSON.parse(dataElement.textContent);
    } catch (err) {
      console.error('Could not read software data', err);
    }
  }

  var softwareForm = document.getElementById('softwareForm');
  if (!softwareForm) return;

  function setSoftwareStatus(message, type) {
    var status = document.getElementById('softwareStatus');
    status.textContent = message;
    status.className = 'adm-location-status' + (type ? ' is-' + type : '');
    status.hidden = !message;
  }

  function notifySuccess(message) {
    setSoftwareStatus(message, 'success');
    if (window.alertify) alertify.success(message);
  }

  function notifyError(message) {
    setSoftwareStatus(message, 'error');
    if (window.alertify) alertify.error(message);
  }

  function resetSoftwareForm() {
    softwareForm.reset();
    softwareForm.elements.originalId.value = '';
    document.getElementById('formTitle').textContent = 'Add software';
    document.getElementById('swSubmit').textContent = 'Add software';
    document.getElementById('swCancel').hidden = true;
    setSoftwareStatus('', '');
  }

  function valueOrEmpty(value) {
    return value === null || value === undefined ? '' : value;
  }

  function editSoftware(id) {
    var software = SOFTWARE[id];
    if (!software) return;

    var info = software.info && typeof software.info === 'object' ? software.info : {};
    var min = software.minimum && typeof software.minimum === 'object' ? software.minimum : {};
    var max = software.maximum && typeof software.maximum === 'object' ? software.maximum : {};
    var features = info.feature_limits && typeof info.feature_limits === 'object' ? info.feature_limits : {};
    var environment = info.environment && typeof info.environment === 'object' ? info.environment : {};

    softwareForm.elements.originalId.value = id;
    softwareForm.elements.id.value = id;
    softwareForm.elements.display.value = software.display || '';
    softwareForm.elements.icon.value = software.icon || '';
    softwareForm.elements.egg.value = valueOrEmpty(info.egg);
    softwareForm.elements.docker_image.value = info.docker_image || '';
    softwareForm.elements.startup.value = info.startup || '';
    softwareForm.elements.environment.value = Object.keys(environment).length ? JSON.stringify(environment, null, 2) : '';
    softwareForm.elements.minRam.value = valueOrEmpty(min.ram);
    softwareForm.elements.minDisk.value = valueOrEmpty(min.disk);
    softwareForm.elements.minCpu.value = valueOrEmpty(min.cpu);
    softwareForm.elements.maxRam.value = valueOrEmpty(max.ram);
    softwareForm.elements.maxDisk.value = valueOrEmpty(max.disk);
    softwareForm.elements.maxCpu.value = valueOrEmpty(max.cpu);
    softwareForm.elements.databases.value = valueOrEmpty(features.databases);
    softwareForm.elements.backups.value = valueOrEmpty(features.backups);
    softwareForm.elements.allocations.value = valueOrEmpty(features.allocations);

    document.getElementById('formTitle').textContent = 'Edit software ' + id;
    document.getElementById('swSubmit').textContent = 'Save changes';
    document.getElementById('swCancel').hidden = false;
    setSoftwareStatus('', '');
    softwareForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
    softwareForm.elements.display.focus({ preventScroll: true });
  }

  function parseEnvironment() {
    var raw = softwareForm.elements.environment.value.trim();
    if (!raw) return {};

    try {
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Environment must be an object.');
      }
      return parsed;
    } catch (err) {
      notifyError('Environment variables must be a valid JSON object.');
      return null;
    }
  }

  async function postSoftware(url, payload, successMessage) {
    var response;
    try {
      response = await fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify(payload)
      });
    } catch (err) {
      console.error('Software request failed', err);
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
      console.error('Software request failed', response.status, raw);
      notifyError(message);
      return;
    }

    notifySuccess(data.message || successMessage);
    setTimeout(function () { window.location.reload(); }, 900);
  }

  function saveSoftware() {
    var environment = parseEnvironment();
    if (environment === null) return;

    var submit = document.getElementById('swSubmit');
    submit.disabled = true;
    setSoftwareStatus('Saving software...', '');

    postSoftware('/admin/software/save', {
      originalId: softwareForm.elements.originalId.value,
      id: softwareForm.elements.id.value,
      display: softwareForm.elements.display.value,
      icon: softwareForm.elements.icon.value,
      egg: softwareForm.elements.egg.value,
      docker_image: softwareForm.elements.docker_image.value,
      startup: softwareForm.elements.startup.value,
      environment: environment,
      minRam: softwareForm.elements.minRam.value,
      minDisk: softwareForm.elements.minDisk.value,
      minCpu: softwareForm.elements.minCpu.value,
      maxRam: softwareForm.elements.maxRam.value,
      maxDisk: softwareForm.elements.maxDisk.value,
      maxCpu: softwareForm.elements.maxCpu.value,
      databases: softwareForm.elements.databases.value,
      backups: softwareForm.elements.backups.value,
      allocations: softwareForm.elements.allocations.value
    }, 'Software saved.').finally(function () {
      submit.disabled = false;
    });
  }

  async function deleteSoftware(id) {
    var software = SOFTWARE[id];
    var name = software && software.display ? software.display : ('software ' + id);
    var confirmed = window.LN
      ? await window.LN.confirm({
          title: 'Delete software',
          message: 'Delete "' + name + '"? Users will no longer be able to deploy with it.',
          confirmText: 'Delete',
          danger: true
        })
      : window.confirm('Delete "' + name + '"? Users will no longer be able to deploy with it.');
    if (!confirmed) return;

    setSoftwareStatus('Deleting software...', '');
    postSoftware('/admin/software/delete', { id: id }, 'Software deleted.');
  }

  softwareForm.addEventListener('submit', function (event) {
    event.preventDefault();
    saveSoftware();
  });

  var cancelButton = document.getElementById('swCancel');
  if (cancelButton) {
    cancelButton.addEventListener('click', resetSoftwareForm);
  }

  document.querySelectorAll('[data-software-action]').forEach(function (button) {
    button.addEventListener('click', function () {
      var id = button.getAttribute('data-software-id');
      if (button.getAttribute('data-software-action') === 'edit') {
        editSoftware(id);
      } else {
        deleteSoftware(id);
      }
    });
  });

  window.saveSoftware = saveSoftware;
  window.editSoftware = editSoftware;
  window.deleteSoftware = deleteSoftware;
  window.resetSoftwareForm = resetSoftwareForm;
})();
