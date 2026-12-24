/** The stylesheet of the HTML report. Inlined into the page so the report is one file. */
export const REPORT_STYLES = `
:root {
  --page: #f6f7f9; --card: #ffffff; --text: #1a1f2b; --muted: #5b6475; --line: #e1e5ec; --code: #eef1f5;
  --critical: #b42318; --high: #c2410c; --medium: #a16207; --low: #1d4ed8; --minimal: #5b6475;
}
@media (prefers-color-scheme: dark) {
  :root {
    --page: #12151b; --card: #1b2029; --text: #e7eaf0; --muted: #9aa4b5; --line: #2c3340; --code: #262d39;
    --critical: #f97066; --high: #fb923c; --medium: #eab308; --low: #60a5fa; --minimal: #9aa4b5;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--page); color: var(--text); font: 16px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 960px; margin: 0 auto; padding: 32px 20px 64px; }
h1 { font-size: 30px; margin: 0 0 4px; }
h2 { font-size: 22px; margin: 40px 0 12px; padding-bottom: 6px; border-bottom: 1px solid var(--line); }
h3 { font-size: 17px; margin: 24px 0 8px; }
p { margin: 8px 0; }
code { background: var(--code); padding: 1px 5px; border-radius: 4px; font: 13px/1.5 ui-monospace, "Cascadia Code", Consolas, monospace; overflow-wrap: anywhere; }
.meta, .note { color: var(--muted); font-size: 14px; }
.lead { font-size: 18px; }
.warning { border-left: 4px solid var(--high); background: var(--card); padding: 8px 12px; border-radius: 4px; }
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 12px; margin: 16px 0; }
.tile { background: var(--card); border: 1px solid var(--line); border-top: 4px solid var(--band); border-radius: 8px; padding: 12px; text-align: center; }
.tile .count { display: block; font-size: 30px; font-weight: 700; color: var(--band); }
.tile .label { color: var(--muted); font-size: 14px; }
.critical { --band: var(--critical); } .high { --band: var(--high); } .medium { --band: var(--medium); }
.low { --band: var(--low); } .minimal { --band: var(--minimal); }
.funnel { padding-left: 22px; }
.finding { background: var(--card); border: 1px solid var(--line); border-left: 6px solid var(--band); border-radius: 8px; padding: 16px 20px; margin: 16px 0; }
.finding-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 12px; }
.finding-head h3 { margin: 0; font-size: 18px; flex: 1 1 300px; }
.severity { color: var(--band); border: 1px solid var(--band); border-radius: 999px; padding: 1px 12px; font-size: 14px; white-space: nowrap; }
.tags { margin: 8px 0 4px; }
.tag { display: inline-block; background: var(--code); color: var(--muted); border-radius: 4px; padding: 0 8px; font-size: 13px; margin-right: 6px; }
.tag.unconfirmed { background: none; color: var(--high); border: 1px solid var(--high); }
dl { margin: 12px 0 0; }
dt { font-weight: 600; margin-top: 10px; }
dd { margin: 2px 0 0; overflow-wrap: anywhere; white-space: pre-wrap; }
dd ul { margin: 0; padding-left: 20px; white-space: normal; }
details { margin-top: 12px; }
summary { cursor: pointer; color: var(--muted); }
.other-places { margin-top: 16px; padding-top: 4px; border-top: 1px solid var(--line); }
.other-places h4 { font-size: 16px; margin: 12px 0 0; }
.other-place { border-left: 4px solid var(--band); padding-left: 12px; }
.other-place > summary { color: var(--text); }
.other-place > summary .severity { margin-right: 6px; }
.other-place > summary .tag { margin: 0 0 0 6px; }
table { width: 100%; border-collapse: collapse; background: var(--card); border: 1px solid var(--line); border-radius: 8px; font-size: 14px; margin: 12px 0; }
th, td { text-align: left; padding: 8px 12px; border-bottom: 1px solid var(--line); vertical-align: top; }
th { color: var(--muted); font-weight: 600; }
tr:last-child td { border-bottom: none; }
.columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 16px; align-items: start; }
@media print { body { background: #fff; } .finding { break-inside: avoid; } details > dl { display: block; } }
`;
