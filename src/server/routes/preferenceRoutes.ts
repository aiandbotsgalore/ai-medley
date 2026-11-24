import type { Request, Response } from "express";
import {
  appendMedleyPreferenceReset,
  readMedleyPreferenceStatus,
  withMedleyPreferenceLock,
} from "../medleyPreferenceStore";

export function handleGetPreferences(
  medleyPreferencePath: string,
  _req: Request,
  res: Response,
) {
  try {
    return res.json({
      success: true,
      ...readMedleyPreferenceStatus(medleyPreferencePath),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, error: error.message });
  }
}

export async function handleResetPreferences(
  medleyPreferencePath: string,
  req: Request,
  res: Response,
) {
  try {
    if (req.body?.confirmation !== "RESET_TASTE_LEARNING") {
      return res.status(400).json({
        success: false,
        error: "Explicit taste-learning reset confirmation is required",
      });
    }
    const reset = await withMedleyPreferenceLock(async () =>
      appendMedleyPreferenceReset({
        filePath: medleyPreferencePath,
      }),
    );
    return res.json({
      success: true,
      appended: reset.appended,
      model: reset.model,
      totalEventCount: reset.events.length,
      message:
        "Learned taste was reset for future arrangements. Earlier feedback remains preserved as inactive history.",
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, error: error.message });
  }
}
