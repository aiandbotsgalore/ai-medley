import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { getAdjacentTab, moveItem } from "./accessibility";

assert.deepEqual(moveItem(["a", "b", "c"], 1, -1), ["b", "a", "c"]);
assert.deepEqual(moveItem(["a", "b", "c"], 1, 1), ["a", "c", "b"]);
assert.deepEqual(moveItem(["a", "b", "c"], 0, -1), ["a", "b", "c"]);
assert.deepEqual(moveItem(["a", "b", "c"], 2, 1), ["a", "b", "c"]);
assert.equal(getAdjacentTab("workshop", "ArrowRight"), "history");
assert.equal(getAdjacentTab("history", "ArrowRight"), "workshop");
assert.equal(getAdjacentTab("workshop", "ArrowLeft"), "history");
assert.equal(getAdjacentTab("history", "Home"), "workshop");
assert.equal(getAdjacentTab("workshop", "End"), "history");

const root = process.cwd();
const read = (relativePath: string) =>
  fs.readFileSync(path.join(root, relativePath), "utf8");
const app =
  read("src/App.tsx") + read("src/components/SessionWorkspaceView.tsx");
const config = read("src/components/ConfigPanel.tsx");
const library = read("src/components/LibrarySidebar.tsx");
const history = read("src/components/HistoryBrowser.tsx");
const header = read("src/components/Header.tsx");
const candidateReview = read("src/components/CandidateReviewPanel.tsx");
const workflowStageRail = read("src/components/WorkflowStageRail.tsx");
const production = read("src/components/ProductionWorkspace.tsx");
const diagnostics = read("src/components/DiagnosticsDrawer.tsx");
const logPanel = read("src/components/LogPanel.tsx");
const css = read("src/index.css");

for (const contract of [
  'role="tablist"',
  'role="tab"',
  'role="tabpanel"',
  'role="progressbar"',
  'role="alert"',
]) {
  assert.ok(app.includes(contract), `App must include ${contract}`);
}
for (const contract of [
  'role="dialog"',
  'aria-modal="true"',
  'aria-labelledby="configuration-title"',
  'event.key === "Escape"',
  'event.key === "Tab"',
  "htmlFor=",
]) {
  assert.ok(config.includes(contract), `Config dialog must include ${contract}`);
}
assert.ok(library.includes("Move ${file.originalName} up"));
assert.ok(library.includes("Move ${file.originalName} down"));
assert.ok(library.includes("Remove ${file.originalName}"));
assert.ok(history.includes("Load session from"));
assert.ok(history.includes("Download MP3 from"));
assert.ok(history.includes("Delete session from"));
assert.ok(history.includes("Needs your attention"));
assert.ok(history.includes("Review preserved drafts"));
assert.ok(history.includes("payload.success !== true"));
assert.ok(history.includes("canDownload"));
assert.ok(candidateReview.includes("{projection.title}"));
assert.ok(candidateReview.includes("{projection.message}"));
assert.ok(candidateReview.includes("titleRef.current?.focus()"));
assert.ok(candidateReview.includes('tabIndex={-1}'));
assert.ok(candidateReview.includes("listening guidance only"));
assert.ok(candidateReview.includes("Listening to Draft"));
assert.ok(candidateReview.includes("Tell the app about your taste (optional)"));
assert.ok(candidateReview.includes("Transition previews"));
assert.ok(header.includes('aria-label="Start a new session"'));
assert.ok(header.includes("keeps library and history"));
assert.ok(header.includes('aria-label={currentTask}'));
assert.ok(header.includes("allowModelSwitch"));
assert.ok(workflowStageRail.includes('aria-current={isCurrent ? "step"'));
assert.ok(workflowStageRail.includes('aria-label="Medley session progress"'));
assert.ok(workflowStageRail.includes('role="status"'));
assert.ok(production.includes('aria-labelledby="production-title"'));
assert.ok(production.includes("titleRef.current?.focus()"));
assert.ok(production.includes('role="progressbar"'));
assert.ok(production.includes("Preserved work"));
assert.ok(production.includes("What happens next"));
assert.ok(diagnostics.includes("<details"));
assert.ok(diagnostics.includes("Technical details and activity"));
assert.ok(logPanel.includes('role="log"'));
assert.ok(!logPanel.includes("detectPhaseIndex"));
assert.ok(!logPanel.includes("Target Achieved"));
assert.ok(css.includes(":focus-visible"));
assert.ok(css.includes("prefers-reduced-motion: reduce"));
assert.ok(css.includes("--signal-creative"));
assert.ok(app.includes("const isInputStage = isIdle || isUploading"));
assert.ok(app.includes('role="progressbar"'));
assert.ok(app.includes('data-testid="new-session-ready"'));
assert.ok(app.includes("Fresh session ready"));
assert.ok(app.includes("Prepare your session"));
assert.ok(app.includes("Create medley drafts"));
assert.ok(app.includes("<WorkflowStageRail"));
assert.ok(app.includes('activeTab === "workshop"'));
assert.ok(app.includes("Browsing saved sessions"));
assert.ok(!app.includes("dangerouslySetInnerHTML"));
assert.ok(!app.includes("44.1kHz"));
assert.ok(!app.includes("No Active Output"));
assert.ok(!app.includes("fonts.googleapis.com"));
assert.ok(config.includes('element.setAttribute("inert", "")'));
assert.ok(config.includes("Changes are applied only when you choose Save changes."));
assert.ok(config.includes('aria-label="Cancel settings changes"'));
assert.ok(config.includes("onClick={saveChanges}"));
assert.ok(config.includes("Save changes"));
assert.ok(!config.includes('id="automatic-openrouter-api-key"'));
assert.ok(library.includes("Credential configured"));
assert.ok(library.includes("Local engine"));
assert.ok(library.includes('className="grid h-11 w-11'));
assert.ok(library.includes('className="w-11 h-11'));
assert.ok(!library.includes('className="w-8 h-8'));
assert.ok(css.includes("min-height: 44px"));
for (const [name, source] of [
  ["App", app],
  ["Configuration", config],
  ["Library", library],
  ["Candidate Review", candidateReview],
  ["History", history],
  ["Production", production],
] as const) {
  assert.ok(
    !source.includes("text-[9px]"),
    `${name} must not use unreadable 9px interface text`,
  );
}

console.log("accessibility tests passed");
