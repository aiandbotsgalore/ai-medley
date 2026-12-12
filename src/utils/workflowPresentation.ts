import type { SSEStreamStatus } from "../hooks/useSSEStream";
import type { CandidateReviewProjection } from "../server/candidateReviewProjection";

export type AppWorkflowStatus =
  | "idle"
  | "uploading"
  | "running"
  | "manual_review_required"
  | "completed"
  | "error";

export type WorkflowStageId =
  | "prepare"
  | "analyze"
  | "render"
  | "review"
  | "verify";

export type WorkflowTone =
  | "neutral"
  | "active"
  | "attention"
  | "danger"
  | "verified";

export const WORKFLOW_STAGES: ReadonlyArray<{
  id: WorkflowStageId;
  label: string;
  shortLabel: string;
}> = [
  { id: "prepare", label: "Prepare", shortLabel: "Prepare" },
  { id: "analyze", label: "Analyze & plan", shortLabel: "Plan" },
  { id: "render", label: "Render drafts", shortLabel: "Render" },
  { id: "review", label: "Review & pick", shortLabel: "Review" },
  { id: "verify", label: "Final MP3", shortLabel: "Final" },
];

export type WorkflowPresentation = {
  stageId: WorkflowStageId;
  stageIndex: number;
  title: string;
  message: string;
  nextStep: string;
  preservedWork: string | null;
  tone: WorkflowTone;
  isVerifiedFinal: boolean;
  connectionNotice: string | null;
};

export type WorkflowPresentationInput = {
  status: AppWorkflowStatus;
  review?: CandidateReviewProjection | null;
  selectedTrackCount: number;
  libraryTrackCount: number;
  configLoaded: boolean;
  hasProviderCredential: boolean;
  providerLabel: string;
  currentPhase?: string | null;
  preAnalysisProgress?: { current: number; total: number } | null;
  renderProgress?: { percent: number } | null;
  streamStatus?: SSEStreamStatus;
  errorMessage?: string | null;
  legacyFinalAvailable?: boolean;
};

function stageIndex(stageId: WorkflowStageId) {
  return WORKFLOW_STAGES.findIndex((stage) => stage.id === stageId);
}

function connectionNotice(
  status: AppWorkflowStatus,
  streamStatus: SSEStreamStatus | undefined,
) {
  if (status !== "running") return null;
  if (streamStatus === "reconnecting") {
    return "Live updates are reconnecting. Server work and preserved drafts are unaffected.";
  }
  if (streamStatus === "failed") {
    return "Live updates are unavailable. The server may still be working; refresh before starting another run.";
  }
  return null;
}

function result(
  input: WorkflowPresentationInput,
  value: Omit<WorkflowPresentation, "stageIndex" | "connectionNotice">,
): WorkflowPresentation {
  return {
    ...value,
    stageIndex: stageIndex(value.stageId),
    connectionNotice: connectionNotice(input.status, input.streamStatus),
  };
}

export function deriveWorkflowPresentation(
  input: WorkflowPresentationInput,
): WorkflowPresentation {
  // Never let stale manualReviewData from an earlier draft or finalized session
  // hijack live progress while a new draft or branched session is actively running.
  const review = input.status === "running" ? null : input.review;
  const verifiedFinal =
    review?.status === "finalized" &&
    review.final?.integrityVerified === true;

  if (verifiedFinal) {
    return result(input, {
      stageId: "verify",
      title: review.title,
      message: review.message,
      nextStep: "Listen, download, or start a new session when you are ready.",
      preservedWork: `${review.candidateCount} draft${review.candidateCount === 1 ? "" : "s"} preserved with this session.`,
      tone: "verified",
      isVerifiedFinal: true,
    });
  }

  if (review?.status === "finalized") {
    return result(input, {
      stageId: "verify",
      title: "Final verification required",
      message:
        "The session reports completion, but the final MP3 has not passed every integrity check.",
      nextStep: "Refresh the session evidence or follow the available recovery action.",
      preservedWork: `${review.candidateCount} draft${review.candidateCount === 1 ? "" : "s"} remain preserved.`,
      tone: "attention",
      isVerifiedFinal: false,
    });
  }

  if (review?.status === "finalizing") {
    return result(input, {
      stageId: "verify",
      title: review.title,
      message: review.message,
      nextStep: review.actions.includes("resume_finalization")
        ? "Resume verification without rendering the draft again."
        : "Wait for authoritative final verification.",
      preservedWork: `${review.candidateCount} selected and comparison draft${review.candidateCount === 1 ? "" : "s"} remain preserved.`,
      tone: "active",
      isVerifiedFinal: false,
    });
  }

  if (
    input.status !== "running" &&
    review &&
    (review.candidateCount > 0 ||
      ["draft_ready", "review_required", "recoverable_error"].includes(
        review.status,
      ))
  ) {
    return result(input, {
      stageId: "review",
      title: review.title,
      message: review.message,
      nextStep: review.actions.includes("approve_candidate")
        ? "Listen to the available drafts, then choose the one you want to make final."
        : review.actions.includes("resume_audio_review")
          ? "Review the preserved drafts and resume the interrupted review when ready."
          : "Review the preserved work and follow the available recovery action.",
      preservedWork: `${review.candidateCount} draft${review.candidateCount === 1 ? "" : "s"} preserved and visible.`,
      tone: review.status === "recoverable_error" ? "attention" : "neutral",
      isVerifiedFinal: false,
    });
  }

  if (input.status === "manual_review_required") {
    return result(input, {
      stageId: "review",
      title: "Loading your preserved drafts",
      message:
        "The server reported that your decision is required. Candidate details are being refreshed.",
      nextStep: "Wait for Candidate Review to load before taking another action.",
      preservedWork: "Rendered work remains on the server.",
      tone: "attention",
      isVerifiedFinal: false,
    });
  }

  if (input.status === "completed") {
    return result(input, {
      stageId: "verify",
      title: input.legacyFinalAvailable
        ? "Legacy output available"
        : "Final verification required",
      message: input.legacyFinalAvailable
        ? "This older output can be played, but it does not include the complete current verification record."
        : "A client completion state exists without an integrity-verified final projection.",
      nextStep: "Open the session details and verify the final evidence.",
      preservedWork: input.legacyFinalAvailable
        ? "The legacy audio file remains preserved."
        : null,
      tone: "attention",
      isVerifiedFinal: false,
    });
  }

  if (input.status === "error") {
    return result(input, {
      stageId: "prepare",
      title: "No final MP3 was created",
      message:
        input.errorMessage ??
        "The session stopped before a verified final MP3 was created.",
      nextStep: "Retry AI, change the model, or cancel this attempt.",
      preservedWork:
        "Your source tracks and any previously registered drafts remain preserved.",
      tone: "danger",
      isVerifiedFinal: false,
    });
  }

  if (input.status === "uploading") {
    return result(input, {
      stageId: "prepare",
      title: "Adding audio to your library",
      message: "Each track is stored and registered before it appears.",
      nextStep: "Choose the tracks you want after the upload finishes.",
      preservedWork: "Previously registered tracks remain available.",
      tone: "active",
      isVerifiedFinal: false,
    });
  }

  if (input.status === "running") {
    const rawPhase = (input.currentPhase ?? "").trim();
    const phase = rawPhase.toLowerCase();
    const isPolishing =
      phase.includes("seam_repair") ||
      phase.includes("polishing") ||
      phase.includes("polish") ||
      phase.includes("repairing") ||
      phase.includes("repair") ||
      phase.includes("correction");
    if (isPolishing) {
      const passMatch = rawPhase.match(/\(\s*pass\s+(\d+\s*\/\s*\d+)\s*\)/i);
      const title = passMatch
        ? `Polishing rough transitions (Pass ${passMatch[1].replace(/\s+/g, "")})`
        : "Polishing rough transitions";
      return result(input, {
        stageId: "render",
        title,
        message:
          "Testing cleaner seam strategies locally before finalizing your draft.",
        nextStep:
          "Your draft will open for listening as soon as seam polishing finishes.",
        preservedWork:
          "Automatic seam polishing runs internally — none of your 3 draft slots are used.",
        tone: "active",
        isVerifiedFinal: false,
      });
    }
    const isRendering =
      Boolean(input.renderProgress) ||
      ["render", "build", "ffmpeg", "candidate", "review", "tweak", "fix"].some(
        (term) => phase.includes(term),
      );
    if (isRendering) {
      return result(input, {
        stageId: "render",
        title: "Rendering and verifying your drafts",
        message:
          "The chosen arrangement is being rendered locally and checked before it can appear in Candidate Review.",
        nextStep: "A verified draft will open for listening as soon as it is registered.",
        preservedWork: "Completed registered drafts are never overwritten.",
        tone: "active",
        isVerifiedFinal: false,
      });
    }
    if (input.preAnalysisProgress) {
      return result(input, {
        stageId: "analyze",
        title: "Analyzing the selected tracks",
        message:
          "The local engine is measuring phrases, vocals, harmony, structure, tempo, and energy.",
        nextStep: "Next, the app will plan a locally authorized musical journey.",
        preservedWork: "Your source tracks remain unchanged.",
        tone: "active",
        isVerifiedFinal: false,
      });
    }
    return result(input, {
      stageId: "analyze",
      title: "Planning your medley",
      message:
        "The app is choosing among locally measured sections and transitions.",
      nextStep: "Next, the accepted plan will be compiled and rendered locally.",
      preservedWork: "Your selected tracks and saved session state are preserved.",
      tone: "active",
      isVerifiedFinal: false,
    });
  }

  if (!input.configLoaded) {
    return result(input, {
      stageId: "prepare",
      title: "Loading your workspace",
      message: "Saved settings and library information are being restored.",
      nextStep: "Wait for readiness checks to finish.",
      preservedWork: "Existing library and session data are not being changed.",
      tone: "neutral",
      isVerifiedFinal: false,
    });
  }
  if (input.libraryTrackCount < 2 || input.selectedTrackCount < 2) {
    return result(input, {
      stageId: "prepare",
      title: "Choose at least two tracks",
      message:
        input.libraryTrackCount < 2
          ? "Add or recover audio, then select the songs for this medley."
          : `${input.selectedTrackCount} of ${input.libraryTrackCount} tracks selected.`,
      nextStep: "Select two or more tracks to create medley drafts.",
      preservedWork: input.libraryTrackCount
        ? `${input.libraryTrackCount} library track${input.libraryTrackCount === 1 ? "" : "s"} available.`
        : null,
      tone: "neutral",
      isVerifiedFinal: false,
    });
  }
  if (!input.hasProviderCredential) {
    return result(input, {
      stageId: "prepare",
      title: `${input.providerLabel} setup needed`,
      message: "The selected tracks are ready, but no provider credential is configured.",
      nextStep: `Open Settings and configure ${input.providerLabel}.`,
      preservedWork: `${input.selectedTrackCount} selected tracks remain ready.`,
      tone: "attention",
      isVerifiedFinal: false,
    });
  }
  return result(input, {
    stageId: "prepare",
    title: "Ready to create medley drafts",
    message: `${input.selectedTrackCount} selected tracks will be analyzed locally before planning.`,
    nextStep: "Review the mix settings, then create the drafts.",
    preservedWork: `${input.libraryTrackCount} library track${input.libraryTrackCount === 1 ? "" : "s"} available.`,
    tone: "neutral",
    isVerifiedFinal: false,
  });
}
