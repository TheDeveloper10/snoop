/**
 * The script of the HTML report. Inlined into the page so the report is one file.
 *
 * It only reads what the page already holds (the `data-` attributes of the table rows) and never
 * gets model text as code, so nothing a model wrote can run. Everything it adds is comfort:
 * filters with counts, search, one problem beside the list on a wide screen, and the reader's
 * own note per problem, which is kept in the browser's local storage under the run id.
 *
 * Plain JavaScript without template strings, because it sits inside one here.
 */
export const REPORT_SCRIPT = `
(function () {
  'use strict';
  var section = document.getElementById('problems');
  var rows = section ? [].slice.call(section.querySelectorAll('tr[data-problem]')) : [];
  if (rows.length === 0) return;

  var details = document.getElementById('details');
  var search = document.getElementById('search');
  var shownCount = document.getElementById('shown-count');
  var clearButton = document.getElementById('clear-filters');
  var noMatch = document.getElementById('no-match');
  var facetButtons = [].slice.call(section.querySelectorAll('button[data-facet]'));
  // The same width as in the stylesheet: from here on one problem is shown beside the list.
  var wideScreen = window.matchMedia('(min-width: 1180px)');
  var storageKey = 'snoop-notes:' + document.body.getAttribute('data-run');

  var items = rows.map(function (row) {
    var article = document.getElementById('problem-' + row.getAttribute('data-problem'));
    return {
      row: row,
      article: article,
      link: row.querySelector('a'),
      heading: article.querySelector('h3'),
      mark: row.querySelector('.mark'),
      noteButtons: [].slice.call(article.querySelectorAll('button[data-note]')),
      key: row.getAttribute('data-key'),
      text: (row.textContent + ' ' + textOf(article)).toLowerCase()
    };
  });

  var notes = storedNotes() || {};
  var canStore = true;
  var picked = {};      // facet name -> list of the values that are switched on
  var query = '';
  var selected = null;

  // All text of a problem's sheet. The note buttons are left out: their labels are the same on every sheet.
  function textOf(article) {
    return [].slice.call(article.children)
      .filter(function (part) { return !part.classList.contains('note-box'); })
      .map(function (part) { return part.textContent; })
      .join(' ');
  }

  // Null when the storage cannot be read.
  function storedNotes() {
    try {
      var stored = JSON.parse(localStorage.getItem(storageKey));
      return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
    } catch (error) {
      return null;
    }
  }

  // The report can be open in two tabs, so the stored notes are read again before one of them changes.
  function setNote(item, note) {
    if (canStore) notes = storedNotes() || notes;
    if (note === 'open') delete notes[item.key]; else notes[item.key] = note;
    try {
      localStorage.setItem(storageKey, JSON.stringify(notes));
    } catch (error) {
      // Storage can be full or switched off; the notes then live until the page is closed.
      canStore = false;
    }
  }

  // Anything else that got into the storage counts as no note.
  function noteOf(item) {
    var note = notes[item.key];
    return note === 'checked' || note === 'wrong' ? note : 'open';
  }

  // A problem that was found at several places has the values of all its places, one per line.
  function hasValue(item, facet, value) {
    if (facet === 'note') return noteOf(item) === value;
    return (item.row.getAttribute('data-' + facet) || '').split('\\n').indexOf(value) !== -1;
  }

  // Values of one facet are alternatives ("critical or high"); different facets must all fit.
  function fits(item, facetToSkip) {
    for (var facet in picked) {
      if (facet === facetToSkip || picked[facet].length === 0) continue;
      if (!picked[facet].some(function (value) { return hasValue(item, facet, value); })) return false;
    }
    return query === '' || item.text.indexOf(query) !== -1;
  }

  function isFiltered() {
    for (var facet in picked) {
      if (picked[facet].length > 0) return true;
    }
    return query !== '';
  }

  function clearFilters() {
    picked = {};
    query = '';
    search.value = '';
  }

  function itemOf(element) {
    for (var index = 0; index < items.length; index++) {
      if (items[index].row === element || items[index].article === element) return items[index];
    }
    return null;
  }

  // The problem the address points at ("#problem-7"), or null.
  function problemInAddress() {
    var target = location.hash ? document.getElementById(location.hash.slice(1)) : null;
    return target ? itemOf(target) : null;
  }

  // With a modifier key a link keeps its normal meaning, for example "open in a new tab".
  function withModifier(event) {
    return event.ctrlKey || event.metaKey || event.shiftKey;
  }

  function select(item, rememberInAddress) {
    if (selected) {
      selected.row.classList.remove('selected');
      selected.article.classList.remove('selected');
      selected.link.removeAttribute('aria-current');
    }
    selected = item;
    if (!item) return;
    item.row.classList.add('selected');
    item.article.classList.add('selected');
    item.link.setAttribute('aria-current', 'true');
    details.scrollTop = 0;
    if (rememberInAddress && history.replaceState) history.replaceState(null, '', item.link.getAttribute('href'));
  }

  // leftItem: the problem the reader has just marked. When the mark takes it out of the list, the next one is shown.
  function refresh(leftItem) {
    var visible = [];
    items.forEach(function (item) {
      var note = noteOf(item);
      var isShown = fits(item);
      item.row.hidden = !isShown;
      item.article.hidden = !isShown;
      if (isShown) visible.push(item);

      item.row.classList.toggle('not-a-problem', note === 'wrong');
      item.mark.hidden = note === 'open';
      item.noteButtons.forEach(function (button) {
        var isOn = button.getAttribute('data-note') === note;
        button.setAttribute('aria-pressed', String(isOn));
        if (isOn) item.mark.textContent = button.textContent;
      });
    });

    // A count says how many problems the option would show with the other filters as they are.
    facetButtons.forEach(function (button) {
      var facet = button.getAttribute('data-facet');
      var value = button.getAttribute('data-value');
      var count = items.filter(function (item) { return fits(item, facet) && hasValue(item, facet, value); }).length;
      button.querySelector('.count').textContent = count;
      button.classList.toggle('empty', count === 0);
      button.setAttribute('aria-pressed', String((picked[facet] || []).indexOf(value) !== -1));
    });

    shownCount.textContent = visible.length;
    noMatch.hidden = visible.length > 0;
    clearButton.hidden = !isFiltered();
    section.classList.toggle('filtered', isFiltered());
    if (!selected || selected.row.hidden) {
      var following = leftItem ? visible.filter(function (item) { return items.indexOf(item) > items.indexOf(leftItem); }) : [];
      // An address that names a problem goes on naming the one that is shown.
      select(following[0] || visible[0] || null, problemInAddress() !== null);
    }
  }

  function toggleValue(facet, value) {
    var values = picked[facet] || [];
    var index = values.indexOf(value);
    if (index === -1) values.push(value); else values.splice(index, 1);
    picked[facet] = values;
  }

  function selectFromAddress() {
    var item = problemInAddress();
    if (!item || item.row.hidden) return;
    select(item, false);
    // The browser jumps to the sheet, which a wide screen always shows. The row can be far down the list.
    if (wideScreen.matches) item.row.scrollIntoView({ block: 'nearest' });
  }

  section.addEventListener('click', function (event) {
    var facetButton = event.target.closest('button[data-facet]');
    if (facetButton) {
      toggleValue(facetButton.getAttribute('data-facet'), facetButton.getAttribute('data-value'));
      refresh();
      return;
    }
    var noteButton = event.target.closest('button[data-note]');
    if (noteButton) {
      var noted = itemOf(noteButton.closest('.problem'));
      setNote(noted, noteButton.getAttribute('data-note'));
      refresh(noted);
      // A filter on the notes can take the problem out of the list, and the pressed button with it.
      if (noted.row.hidden) (selected ? selected.heading : search).focus();
      return;
    }
    // On a narrow screen the link simply jumps to the problem further down the page.
    var row = event.target.closest('tr[data-problem]');
    if (row && wideScreen.matches && !withModifier(event)) {
      event.preventDefault();
      var opened = itemOf(row);
      select(opened, true);
      // Enter on the link is a click without a mouse. The keyboard goes on in the sheet, which
      // comes after the whole list in the page: Tab would otherwise pass every row first.
      if (event.detail === 0) opened.heading.focus();
    }
  });

  section.addEventListener('keydown', function (event) {
    // Escape in a sheet goes back to its row in the list.
    if (event.key === 'Escape') {
      var sheet = event.target.closest('.problem');
      if (sheet) {
        event.preventDefault();
        itemOf(sheet).link.focus();
      }
      return;
    }
    // Arrow keys move through the list while a problem's link has the focus.
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    var row = event.target.closest('tr[data-problem]');
    if (!row) return;
    var visible = items.filter(function (item) { return !item.row.hidden; });
    var next = visible[visible.indexOf(itemOf(row)) + (event.key === 'ArrowDown' ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    next.link.focus();
    if (wideScreen.matches) select(next, true);
  });

  search.addEventListener('input', function () {
    query = search.value.trim().toLowerCase();
    refresh();
  });

  clearButton.addEventListener('click', function () {
    clearFilters();
    refresh();
    // The button hides itself, so the keyboard goes on from the search field.
    search.focus();
  });

  // The numbers in the summary are filters too: "Critical" shows the critical problems.
  document.addEventListener('click', function (event) {
    var shortcut = event.target.closest('a[data-pick-facet]');
    if (!shortcut || withModifier(event)) return;
    var facet = shortcut.getAttribute('data-pick-facet');
    var value = shortcut.getAttribute('data-pick-value');
    var exists = facetButtons.some(function (button) {
      return button.getAttribute('data-facet') === facet && button.getAttribute('data-value') === value;
    });
    if (!exists) return;
    clearFilters();
    picked[facet] = [value];
    refresh();
  });

  // Another tab of the same report changed the notes.
  window.addEventListener('storage', function (event) {
    if (event.key !== null && event.key !== storageKey) return;
    notes = storedNotes() || notes;
    refresh();
  });

  window.addEventListener('hashchange', selectFromAddress);
  selectFromAddress();
  refresh();
})();
`;
