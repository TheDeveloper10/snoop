/**
 * The stylesheet of the HTML report. Inlined into the page so the report is one file.
 *
 * Three forms from the same markup:
 * - a document (no script, or paper): summary, table of problems, one sheet per problem;
 * - the same with working filters (script, narrow screen);
 * - a workbench (script, wide screen): filters, table and the sheet of one problem side by side.
 */
export const REPORT_STYLES = `
:root {
  --page: #f6f7f9; --card: #ffffff; --text: #1a1f2b; --muted: #5b6475; --line: #e1e5ec; --code: #eef1f5;
  --accent: #1d4ed8; --selected: #eef3ff; --pressed: #dbe6ff; --control: #b9c2cf; --marked: #fff1cc;
  --critical: #b42318; --high: #c2410c; --medium: #a16207; --low: #1d4ed8; --minimal: #5b6475;
}
@media screen and (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
    --page: #12151b; --card: #1b2029; --text: #e7eaf0; --muted: #9aa4b5; --line: #2c3340; --code: #262d39;
    --accent: #8ab4ff; --selected: #1d2942; --pressed: #2a3d68; --control: #4a5464; --marked: #3d3212;
    --critical: #f97066; --high: #fb923c; --medium: #eab308; --low: #60a5fa; --minimal: #9aa4b5;
  }
}
.critical { --band: var(--critical); } .high { --band: var(--high); } .medium { --band: var(--medium); }
.low { --band: var(--low); } .minimal { --band: var(--minimal); }

* { box-sizing: border-box; }
[hidden] { display: none !important; }
html:not(.js) .js-only { display: none; }
html { scroll-padding-top: 12px; }
body { margin: 0; background: var(--page); color: var(--text); font: 15px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
h1 { font-size: 20px; line-height: 1.3; margin: 0; }
h2 { font-size: 19px; line-height: 1.3; margin: 0 0 10px; }
h3 { font-size: 16px; margin: 20px 0 8px; }
p { margin: 8px 0; }
a { color: var(--accent); }
button, input { font: inherit; color: inherit; }
button { cursor: pointer; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
code { background: var(--code); padding: 1px 5px; border-radius: 4px; font: 0.87em/1.5 ui-monospace, "Cascadia Code", Consolas, monospace; overflow-wrap: anywhere; }
.meta, .note { color: var(--muted); font-size: 14px; }
.lead { font-size: 18px; margin-top: 0; }
.sub { display: block; color: var(--muted); font-size: 13px; font-weight: 400; }
.warning { border-left: 4px solid var(--high); background: var(--code); padding: 8px 12px; border-radius: 4px; }
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

.top { background: var(--card); border-bottom: 1px solid var(--line); padding: 14px 24px; display: flex; flex-wrap: wrap; align-items: center; gap: 10px 28px; }
.top .meta { margin: 2px 0 0; }
.facts { list-style: none; display: flex; flex-wrap: wrap; gap: 6px 24px; margin: 0 0 0 auto; padding: 0; color: var(--muted); font-size: 14px; }
.facts strong { color: var(--text); font-size: 16px; }
main { max-width: 1760px; margin: 0 auto; padding: 16px 16px 64px; }
html:not(.js) main { max-width: 980px; }
main > section + section { margin-top: 32px; }
#about, #not-analyzed { max-width: 980px; }

.summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 520px), 1fr)); gap: 16px; align-items: start; }
.panel { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 16px 20px; min-width: 0; }
.panel .table-scroll { margin-bottom: 0; }
.panel tbody th { white-space: nowrap; }
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(72px, 1fr)); gap: 8px; margin: 12px 0 8px; }
.tile { display: block; text-decoration: none; border: 1px solid var(--line); border-top: 4px solid var(--band); border-radius: 8px; padding: 8px 4px; text-align: center; }
.tile:hover { border-color: var(--band); }
.tile .count { display: block; font-size: 26px; line-height: 1.2; font-weight: 700; color: var(--band); }
.tile .label { color: var(--muted); font-size: 13px; }
.spread { display: flex; gap: 2px; height: 8px; margin: 0 0 12px; }
.spread span { background: var(--band); border-radius: 2px; min-width: 4px; }

.table-scroll { overflow-x: auto; background: var(--card); border: 1px solid var(--line); border-radius: 8px; margin: 12px 0; }
table { width: 100%; border-collapse: collapse; font-size: 14px; }
th, td { text-align: left; padding: 8px 12px; border-bottom: 1px solid var(--line); vertical-align: top; }
thead th { color: var(--muted); font-weight: 600; font-size: 13px; white-space: nowrap; }
tbody tr:last-child > * { border-bottom: none; }
.number { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.sev { color: var(--band); white-space: nowrap; }
.sev strong { font-size: 17px; }
.columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr)); gap: 16px; align-items: start; }
.columns .table-scroll { margin: 0; }

.filters { display: flex; flex-wrap: wrap; gap: 12px 28px; margin-bottom: 14px; font-size: 14px; }
.facet h3 { margin: 0 0 4px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
.options { display: flex; flex-wrap: wrap; gap: 4px; }
.options button { display: flex; align-items: center; gap: 8px; border: 1px solid var(--line); border-radius: 6px; padding: 3px 8px; background: var(--card); text-align: left; }
.options button:hover { background: var(--code); }
.options button[aria-pressed="true"] { background: var(--pressed); border-color: var(--accent); font-weight: 600; }
.options button.empty { color: var(--muted); }
.options .name { overflow-wrap: anywhere; }
.options .count { color: var(--muted); font-weight: 400; font-variant-numeric: tabular-nums; }
.dot { flex: none; width: 10px; height: 10px; border-radius: 2px; background: var(--band); }
.toolbar { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px 16px; margin-bottom: 10px; }
.search { flex: 1 1 240px; display: flex; flex-direction: column; gap: 2px; font-size: 13px; color: var(--muted); }
.search input { font-size: 15px; color: var(--text); padding: 7px 10px; border: 1px solid var(--control); border-radius: 6px; background: var(--card); }
.shown { margin: 0 0 7px; font-size: 14px; color: var(--muted); }
.shown strong { color: var(--text); }
#clear-filters { margin-bottom: 4px; border: 1px solid var(--control); background: var(--card); border-radius: 6px; padding: 4px 12px; font-size: 14px; }
.list { min-width: 0; }
.list .table-scroll { margin-top: 0; }
/* Fixed column widths: a long title or path must wrap or be shortened, not run into the other columns. */
.problems { min-width: 540px; table-layout: fixed; }
.problems th:nth-child(1) { width: 112px; } .problems th:nth-child(3) { width: 21%; } .problems th:nth-child(4) { width: 124px; }
.problems td:nth-child(2) { overflow-wrap: anywhere; }
.problems td:nth-child(3) { color: var(--muted); overflow-wrap: anywhere; }
.problems a { color: inherit; font-weight: 600; text-decoration: none; }
.problems a:hover { text-decoration: underline; }
.problems tr.not-a-problem a { color: var(--muted); font-weight: 400; }
.place { display: flex; margin-top: 2px; color: var(--muted); font: 12.5px/1.5 ui-monospace, "Cascadia Code", Consolas, monospace; white-space: nowrap; }
.place .dir { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
/* The folder gives way first. A file name longer than the column goes on in the next line. */
.place .file { flex: none; max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
.keys { margin: 8px 0 0; font-size: 13px; }
@media (hover: none) { .keys { display: none; } }
.mark { display: inline-block; margin-left: 4px; border: 1px solid var(--control); border-radius: 999px; padding: 0 8px; font-size: 12px; color: var(--muted); white-space: nowrap; }
.unverified { color: var(--high); font-weight: 600; }

.details { margin-top: 16px; }
.problem { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 16px 20px; margin: 0 0 16px; }
.problem h3 { margin: 8px 0 10px; font-size: 18px; line-height: 1.35; overflow-wrap: anywhere; }
.tags { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 0; font-size: 13px; }
.severity { color: var(--band); border: 1px solid var(--band); border-radius: 999px; padding: 0 10px; white-space: nowrap; }
.tag { background: var(--code); color: var(--muted); border-radius: 4px; padding: 0 8px; }
.tag.unconfirmed { background: none; color: var(--high); border: 1px solid var(--high); }
.note-box { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 6px; background: var(--page); font-size: 14px; }
.note-label { flex: 1 1 100%; color: var(--muted); font-size: 13px; }
.note-box button { border: 1px solid var(--control); border-radius: 6px; padding: 2px 10px; background: var(--card); }
.note-box button[aria-pressed="true"] { background: var(--pressed); border-color: var(--accent); font-weight: 600; }
dl { margin: 12px 0 0; }
dt { font-weight: 600; margin-top: 12px; }
dd { margin: 2px 0 0; overflow-wrap: anywhere; white-space: pre-wrap; }
dd.plain { white-space: normal; }
dd ul { margin: 0; padding-left: 20px; }
dd .meta { margin: 4px 0 0; font-size: 13px; }
.code { margin: 4px 0 0; padding: 8px 0; background: var(--code); border-radius: 6px; overflow-x: auto; font: 12.5px/1.6 ui-monospace, "Cascadia Code", Consolas, monospace; tab-size: 4; }
.code code { display: block; width: max-content; min-width: 100%; padding: 0; background: none; font: inherit; overflow-wrap: normal; white-space: pre; }
.line { display: block; padding-right: 12px; }
.line.marked { background: var(--marked); box-shadow: inset 3px 0 0 var(--band); }
.other-places { margin-top: 16px; padding-top: 4px; border-top: 1px solid var(--line); }
.other-places h4 { font-size: 16px; margin: 12px 0 0; }
.other-place { margin-top: 10px; padding-left: 12px; border-left: 4px solid var(--band); }
.other-place > summary { cursor: pointer; overflow-wrap: anywhere; }
.other-place > summary .severity, .other-place > summary .tag { font-size: 13px; }
.other-place > summary .severity { margin-right: 6px; }
.other-place > summary .tag { margin-left: 6px; white-space: nowrap; }
.no { display: inline-block; width: 5ch; margin-right: 12px; text-align: right; color: var(--muted); user-select: none; }
.line.marked .no { color: var(--text); font-weight: 600; }

.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin: 12px 0; }
.stats div { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 10px 14px; }
.stats dt { margin: 0; font-weight: 400; font-size: 13px; color: var(--muted); }
.stats dd { font-size: 20px; font-weight: 600; white-space: normal; }
.funnel tbody th { font-weight: 400; }
.bar-cell { width: 34%; vertical-align: middle; }
.bar { display: block; height: 10px; min-width: 2px; border-radius: 2px; background: var(--accent); }

@media screen and (min-width: 1180px) {
  .js .bench { display: grid; grid-template-columns: 210px minmax(0, 1fr) minmax(380px, 30%); gap: 16px; align-items: start; }
  .js .filters { flex-direction: column; flex-wrap: nowrap; gap: 16px; margin: 0; }
  .js .options { flex-direction: column; flex-wrap: nowrap; gap: 1px; }
  .js .options button { width: 100%; padding: 4px 8px; border-color: transparent; background: transparent; }
  .js .options button:hover { background: var(--code); }
  .js .options button[aria-pressed="true"] { background: var(--pressed); }
  .js .options .name { flex: 1; }
  .js .details { position: sticky; top: 12px; max-height: calc(100vh - 24px); overflow-y: auto; margin: 0; border-radius: 8px; }
  .js .problem { margin: 0; }
  .js .problem:not(.selected) { display: none; }
  .js .problems { min-width: 0; }
  .js .problems tbody tr { cursor: pointer; }
  .js .problems tbody tr:hover { background: var(--code); }
  .js .problems tbody tr.selected { background: var(--selected); box-shadow: inset 3px 0 0 var(--accent); }
}

/* Three panes on a laptop leave the list little room. The group is in the filters and in the sheet beside it. */
@media screen and (min-width: 1180px) and (max-width: 1439px) {
  .js .problems th:nth-child(3), .js .problems td:nth-child(3) { display: none; }
}

@media print {
  body { background: #fff; font-size: 12px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .top { padding: 0 0 8px; }
  main { max-width: none; padding: 12px 0 0; }
  .filters, .search, #clear-filters, .note-box, .keys, .facts li:last-child { display: none; }
  .shown { display: none; }
  .filtered .shown { display: block; }
  .table-scroll { overflow: visible; }
  .problems { min-width: 0; }
  .place { display: block; white-space: normal; word-break: break-all; }
  .problem, .panel, tr { break-inside: avoid; }
  /* Paper cannot be clicked: the other places of a problem are printed open. */
  .other-place::details-content { content-visibility: visible; display: block; }
  h2, h3, dt { break-after: avoid; }
  a { color: inherit; text-decoration: none; }
  .code { overflow: visible; }
  .code code { width: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
  /* A long line that wraps goes on under the code, not under the line number. */
  .line { padding-left: calc(5ch + 12px); text-indent: calc(-5ch - 12px); }
  .no { text-indent: 0; }
}
`;
