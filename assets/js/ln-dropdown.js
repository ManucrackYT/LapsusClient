(function () {
  'use strict';

  if (window.__lnDropdownReady) return;
  window.__lnDropdownReady = true;

  var nextId = 0;

  function textOf(option) {
    return option ? (option.textContent || '').replace(/\s+/g, ' ').trim() : '';
  }

  function getOptionsFor(wrapper) {
    if (wrapper.__lnItems) return wrapper.__lnItems;
    var items = [];
    var menu = wrapper.__lnMenu || wrapper.querySelector('.ln-dd-menu');
    if (!menu) return items;
    var els = menu.querySelectorAll('.ln-dd-option');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      items.push({ el: el, opt: el.__lnOpt, index: el.__lnIndex });
    }
    return items;
  }

  function syncSelected(select, wrapper, labelEl) {
    var option = select.options[select.selectedIndex];
    if (labelEl) labelEl.textContent = textOf(option);

    var items = getOptionsFor(wrapper);
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var selected = select.selectedIndex >= 0 && item.index === select.selectedIndex;
      item.el.classList.toggle('is-selected', selected);
      item.el.setAttribute('aria-selected', selected ? 'true' : 'false');
    }
  }

  function setActive(wrapper, select, labelEl, index) {
    wrapper.__lnActive = index;

    var items = getOptionsFor(wrapper);
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      item.el.classList.toggle('is-active', item.index === index);
      var selected = select.selectedIndex >= 0 && item.index === select.selectedIndex;
      item.el.classList.toggle('is-selected', selected);
      item.el.setAttribute('aria-selected', selected ? 'true' : 'false');
    }

    var active = items[index];
    if (active) active.el.scrollIntoView({ block: 'nearest' });
  }

  function move(wrapper, select, labelEl, dir) {
    var items = getOptionsFor(wrapper);
    if (!items.length) return;
    var current = wrapper.__lnActive;
    if (current == null) current = select.selectedIndex >= 0 ? select.selectedIndex : 0;
    var next = current;
    for (var guard = 0; guard < items.length * 2 + 2; guard++) {
      next += dir;
      if (dir > 0) {
        if (next >= items.length) { next = items.length - 1; break; }
      } else {
        if (next < 0) { next = 0; break; }
      }
      var item = items[next];
      if (!item.opt.disabled) {
        setActive(wrapper, select, labelEl, next);
        return;
      }
    }
    setActive(wrapper, select, labelEl, next);
  }

  function cardOf(wrapper) {
    return wrapper.closest('.security-card, .card, .rounded-xl.bg-white');
  }

  function setCardOpen(wrapper, open) {
    var card = cardOf(wrapper);
    if (!card) return;
    if (open) {
      card.classList.add('ln-dd-card-open');
    } else if (!card.querySelector('.ln-dd.is-open')) {
      card.classList.remove('ln-dd-card-open');
    }
  }

  function closeDropdown(wrapper, trigger) {
    if (!wrapper.classList.contains('is-open')) return;
    wrapper.classList.remove('is-open');
    wrapper.classList.remove('is-up');
    if (wrapper.__lnMenu) wrapper.__lnMenu.classList.remove('is-open');
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
    setCardOpen(wrapper, false);
  }

  function closeAllExcept(except) {
    var open = document.querySelectorAll('.ln-dd.is-open');
    for (var i = 0; i < open.length; i++) {
      var w = open[i];
      if (w === except) continue;
      w.classList.remove('is-open');
      w.classList.remove('is-up');
      if (w.__lnMenu) w.__lnMenu.classList.remove('is-open');
      var t = w.querySelector('.ln-dd-trigger');
      if (t) t.setAttribute('aria-expanded', 'false');
      setCardOpen(w, false);
    }
  }

  function openDropdown(wrapper, trigger) {
    if (trigger.disabled) return false;
    if (wrapper.classList.contains('is-open')) {
      closeDropdown(wrapper, trigger);
      return false;
    }
    closeAllExcept(wrapper);
    wrapper.classList.add('is-open');
    trigger.setAttribute('aria-expanded', 'true');
    setCardOpen(wrapper, true);
    wrapper.classList.remove('is-up');

    var menuEl = wrapper.__lnMenu;
    if (!menuEl) return false;
    if (menuEl.parentNode !== document.body) document.body.appendChild(menuEl);

    var rect = trigger.getBoundingClientRect();
    var gap = 8;
    menuEl.style.position = 'fixed';
    menuEl.style.right = 'auto';
    menuEl.style.zIndex = '1000';
    menuEl.style.minWidth = Math.max(120, Math.round(rect.width)) + 'px';

    var menuHeight = menuEl.offsetHeight;
    var menuWidth = menuEl.offsetWidth;
    var spaceBelow = window.innerHeight - rect.bottom;
    var spaceAbove = rect.top;
    var up = menuHeight > 0 && spaceBelow < menuHeight + gap && spaceAbove > spaceBelow;
    var left = Math.round(rect.left);
    if (left + menuWidth > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - menuWidth - 8);
    }

    menuEl.style.left = left + 'px';
    if (up) {
      menuEl.style.top = 'auto';
      menuEl.style.bottom = Math.round(window.innerHeight - rect.top + gap) + 'px';
      menuEl.style.transformOrigin = 'bottom';
    } else {
      menuEl.style.bottom = 'auto';
      menuEl.style.top = Math.round(rect.bottom + gap) + 'px';
      menuEl.style.transformOrigin = 'top';
    }
    menuEl.classList.toggle('is-up', up);
    menuEl.classList.add('is-open');

    var items = getOptionsFor(wrapper);
    var initial = wrapper.__lnActive;
    if (initial == null) initial = wrapper.__lnSelect.selectedIndex >= 0 ? wrapper.__lnSelect.selectedIndex : 0;
    if (items[initial]) setActive(wrapper, wrapper.__lnSelect, wrapper.querySelector('.ln-dd-label'), initial);
    return true;
  }

  function resolveWrapper(select) {
    var existing = select.closest('.ln-dd');
    if (existing) return existing;

    var wrapper = document.createElement('div');
    wrapper.className = 'ln-dd';
    select.parentNode.insertBefore(wrapper, select);
    wrapper.appendChild(select);

    var layout = ['flex-1', 'w-full', 'w-1/2', 'w-1/3', 'w-1/4', 'w-2/3', 'w-3/4', 'w-32', 'w-auto'];
    for (var i = 0; i < layout.length; i++) {
      if (select.classList.contains(layout[i])) wrapper.classList.add(layout[i]);
    }
    return wrapper;
  }

  function enhance(select) {
    if (select.multiple) return;
    select.classList.add('ln-select');
    var wrapper = resolveWrapper(select);
    if (wrapper.__lnEnhanced) return;

    var uid = 'ln-dd-' + (++nextId);
    var menuId = uid + '-menu';

    var menu = document.createElement('div');
    menu.className = 'ln-dd-menu';
    menu.id = menuId;
    menu.setAttribute('role', 'listbox');

    var opts = Array.prototype.slice.call(select.options);
    var items = [];
    for (var i = 0; i < opts.length; i++) {
      var opt = opts[i];
      var item = document.createElement('button');
      item.type = 'button';
      item.className = 'ln-dd-option';
      item.setAttribute('role', 'option');
      item.id = menuId + '-' + i;
      item.dataset.optIndex = String(i);
      item.textContent = textOf(opt);
      if (opt.disabled) item.disabled = true;
      item.__lnOpt = opt;
      item.__lnIndex = i;
      menu.appendChild(item);
      items.push({ el: item, opt: opt, index: i });
    }

    var labelEl = document.createElement('span');
    labelEl.className = 'ln-dd-label';
    labelEl.textContent = textOf(select.options[select.selectedIndex]);

    var trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'ln-dd-trigger';
    trigger.setAttribute('role', 'combobox');
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', menuId);
    trigger.appendChild(labelEl);

    var arrowEl = document.createElement('span');
    arrowEl.className = 'ln-dd-arrow';
    arrowEl.setAttribute('aria-hidden', 'true');
    trigger.appendChild(arrowEl);

    var chooseActive = function () {
      var it = items[wrapper.__lnActive];
      if (!it) return;
      if (it.opt.disabled) return;
      select.selectedIndex = it.index;
      syncSelected(select, wrapper, labelEl);
      select.dispatchEvent(new Event('change', { bubbles: true }));
      select.dispatchEvent(new Event('input', { bubbles: true }));
      closeDropdown(wrapper, trigger);
      trigger.focus();
    };

    var moveActive = function (dir) {
      var opts = getOptionsFor(wrapper);
      if (!opts.length) return;
      var current = wrapper.__lnActive;
      if (current == null) current = select.selectedIndex >= 0 ? select.selectedIndex : 0;
      var next = current;
      for (var guard = 0; guard < opts.length * 2 + 2; guard++) {
        next += dir;
        if (dir > 0) {
          if (next >= opts.length) { next = opts.length - 1; break; }
        } else {
          if (next < 0) { next = 0; break; }
        }
        var item = opts[next];
        if (!item.opt.disabled) {
          setActive(wrapper, select, labelEl, next);
          trigger.setAttribute('aria-activedescendant', menuId + '-' + next);
          return;
        }
      }
      setActive(wrapper, select, labelEl, next);
      trigger.setAttribute('aria-activedescendant', menuId + '-' + next);
    };

    var openFn = function () { return openDropdown(wrapper, trigger); };
    var closeFn = function () { closeDropdown(wrapper, trigger); };

    trigger.addEventListener('click', function (e) {
      e.preventDefault();
      if (trigger.disabled) return;
      if (openFn()) { /* opened */ } else { closeFn(); }
    });

    trigger.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); openFn(); moveActive(1); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); openFn(); moveActive(-1); return; }
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openFn(); chooseActive(); return; }
      if (e.key === 'Escape') { e.preventDefault(); closeFn(); return; }
      if (e.key === 'Tab') { closeFn(); }
    });

    for (var oi = 0; oi < items.length; oi++) {
      (function (item) {
        item.el.addEventListener('click', function (e) {
          e.preventDefault();
          if (item.opt.disabled) return;
          select.selectedIndex = item.index;
          syncSelected(select, wrapper, labelEl);
          select.dispatchEvent(new Event('change', { bubbles: true }));
          select.dispatchEvent(new Event('input', { bubbles: true }));
          closeDropdown(wrapper, trigger);
          trigger.focus();
        });
      })(items[oi]);
    }

    wrapper.classList.add('is-enhanced');
    wrapper.insertBefore(trigger, select);

    menu.style.position = 'fixed';
    menu.style.right = 'auto';
    menu.style.zIndex = '1000';
    document.body.appendChild(menu);

    trigger.addEventListener('focus', function () { });
    select.addEventListener('change', function () { syncSelected(select, wrapper, labelEl); });
    wrapper.__lnSelect = select;
    wrapper.__lnWrapper = wrapper;
    wrapper.__lnLabel = labelEl;
    wrapper.__lnItems = items;
    wrapper.__lnTrigger = trigger;
    wrapper.__lnLabelEl = labelEl;
    wrapper.__lnMenu = menu;
    wrapper.__lnEnhanced = true;

    syncSelected(select, wrapper, labelEl);
    setActive(wrapper, select, labelEl, select.selectedIndex >= 0 ? select.selectedIndex : 0);
    trigger.setAttribute('aria-activedescendant', menuId + '-' + (wrapper.__lnActive || 0));
  }

  function enhanceAll(root) {
    root = root || document;
    var selects = [];
    var i;

    if (root.nodeType === 1 && root.matches && root.matches('select:not([multiple])')) {
      selects.push(root);
    }

    if (root.querySelectorAll) {
      var found = root.querySelectorAll('select:not([multiple])');
      for (i = 0; i < found.length; i++) selects.push(found[i]);
    }

    for (i = 0; i < selects.length; i++) {
      enhance(selects[i]);
    }
  }

  function hasSelect(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.matches && node.matches('select:not([multiple])')) return true;
    return !!(node.querySelector && node.querySelector('select:not([multiple])'));
  }

  function init() {
    enhanceAll(document);
  }

  document.addEventListener('click', function (e) {
    var target = e.target;
    if (target && target.closest) {
      var dd = target.closest('.ln-dd');
      var menu = target.closest('.ln-dd-menu');
      if (!dd && !menu) closeAllExcept(null);
    }
  });

  document.addEventListener('reset', function (e) {
    var event = e;
    setTimeout(function () {
      var selects = document.querySelectorAll('select:not([multiple])');
      for (var i = 0; i < selects.length; i++) {
        var s = selects[i];
        var w = s.closest('.ln-dd');
        if (w && w.__lnSelect === s) {
          syncSelected(s, w, w.querySelector('.ln-dd-label'));
        }
      }
    }, 0);
  });

  function closeAllOpen() {
    var open = document.querySelectorAll('.ln-dd.is-open');
    for (var i = 0; i < open.length; i++) {
      var w = open[i];
      if (w.classList.contains('is-open')) closeDropdown(w, w.querySelector('.ln-dd-trigger'));
    }
  }

  window.addEventListener('resize', closeAllOpen);
  window.addEventListener('scroll', closeAllOpen);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { init(); });
  } else {
    init();
  }

  var observer = new MutationObserver(function (mutations) {
    for (var i = 0; i < mutations.length; i++) {
      var added = mutations[i].addedNodes;
      for (var j = 0; j < added.length; j++) {
        if (hasSelect(added[j])) enhanceAll(added[j]);
      }
    }
  });

  observer.observe(document.documentElement, { childList: true, subtree: true });

  window.lnEnhanceSelects = enhanceAll;
})();
