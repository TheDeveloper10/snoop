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
      mark: row.querySelector('.mark'),
      noteButtons: [].slice.call(article.querySelectorAll('button[data-note]')),
      key: row.getAttribute('data-key'),
      // The row has the title, the place and the group; the list below the title has all other text.
      text: (row.textContent + ' ' + article.querySelector('dl').textContent).toLowerCase()
    };
  });

  var notes = readNotes();
  var picked = {};      // facet name -> list of the values that are switched on
  var query = '';
  var selected = null;

  function readNotes() {
    try {
      var stored = JSON.parse(localStorage.getItem(storageKey));
      return stored && typeof stored === 'object' ? stored : {};
    } catch (error) {
      return {};
    }
  }

  function saveNotes() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(notes));
    } catch (error) {
      // Storage can be switched off; the note then lives until the page is closed.
    }
  }

  function noteOf(item) {
    return notes[item.key] || 'open';
  }

  function valueOf(item, facet) {
    return facet === 'note' ? noteOf(item) : item.row.getAttribute('data-' + facet);
  }

  // Values of one facet are alternatives ("critical or high"); different facets must all fit.
  function fits(item, facetToSkip) {
    for (var facet in picked) {
      if (facet !== facetToSkip && picked[facet].length > 0 && picked[facet].indexOf(valueOf(item, facet)) === -1) return false;
    }
    return query === '' || item.text.indexOf(query) !== -1;
  }

  function isFiltered() {
    for (var facet in picked) {
      if (picked[facet].length > 0) return true;
    }
    return query !== '';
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
      var count = items.filter(function (item) { return fits(item, facet) && valueOf(item, facet) === value; }).length;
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
      select(following[0] || visible[0] || null, false);
    }
  }

  function toggleValue(facet, value) {
    var values = picked[facet] || [];
    var index = values.indexOf(value);
    if (index === -1) values.push(value); else values.splice(index, 1);
    picked[facet] = values;
  }

  function itemOf(element) {
    for (var index = 0; index < items.length; index++) {
      if (items[index].row === element || items[index].article === element) return items[index];
    }
    return null;
  }

  function selectFromAddress() {
    var target = location.hash ? document.getElementById(location.hash.slice(1)) : null;
    var item = target ? itemOf(target) : null;
    if (item && !item.row.hidden) select(item, false);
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
      var note = noteButton.getAttribute('data-note');
      if (note === 'open') delete notes[noted.key]; else notes[noted.key] = note;
      saveNotes();
      refresh(noted);
      return;
    }
    // On a narrow screen the link simply jumps to the problem further down the page.
    var row = event.target.closest('tr[data-problem]');
    // With a modifier key the link keeps its normal meaning, for example "open in a new tab".
    if (row && wideScreen.matches && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      select(itemOf(row), true);
    }
  });

  // Arrow keys move through the list while a problem's link has the focus.
  section.addEventListener('keydown', function (event) {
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
    picked = {};
    query = '';
    search.value = '';
    refresh();
  });

  // The numbers in the summary are filters too: "Critical" shows the critical problems.
  document.addEventListener('click', function (event) {
    var shortcut = event.target.closest('a[data-pick-facet]');
    if (!shortcut) return;
    var facet = shortcut.getAttribute('data-pick-facet');
    var value = shortcut.getAttribute('data-pick-value');
    var exists = facetButtons.some(function (button) {
      return button.getAttribute('data-facet') === facet && button.getAttribute('data-value') === value;
    });
    if (!exists) return;
    picked = {};
    picked[facet] = [value];
    query = '';
    search.value = '';
    refresh();
  });

  window.addEventListener('hashchange', selectFromAddress);
  refresh();
  selectFromAddress();
})();
`;
