import { supabase } from "./supabase";

type Decision = "not_for_me" | "let_go" | "kept";
export type DecisionReceipt = Record<string, unknown>;

export async function saveAlbumDecision(
  releaseId: string,
  entryId: string | null,
  decision: Decision,
  impressions: string[] | null = null,
  trackIds: string[] = [],
  favoriteTrack: string | null = null,
): Promise<DecisionReceipt> {
  const { data, error } = await supabase.rpc("save_album_decision", {
    target_release: releaseId,
    target_entry: entryId,
    decision,
    selected_impressions: impressions,
    selected_tracks: trackIds,
    favorite_track: favoriteTrack,
  });
  if (error || !data) throw error ?? new Error("Missing album decision");
  return data;
}

let dismissCurrentUndo: (() => void) | undefined;

export function showDecisionUndo(message: string, receipt: DecisionReceipt, onUndo: () => void) {
  dismissCurrentUndo?.();

  const notice = document.createElement("div");
  notice.className = "decision-notice";
  notice.innerHTML = `
    <span role="status"></span>
    <button type="button" class="decision-undo">Undo</button>
    <button type="button" class="decision-dismiss" aria-label="Dismiss undo">×</button>
  `;
  const status = notice.querySelector<HTMLElement>('[role="status"]')!;
  const undo = notice.querySelector<HTMLButtonElement>(".decision-undo")!;
  const close = notice.querySelector<HTMLButtonElement>(".decision-dismiss")!;

  function dismiss() {
    window.clearTimeout(timeout);
    notice.remove();
    if (dismissCurrentUndo === dismiss) dismissCurrentUndo = undefined;
  }

  const timeout = window.setTimeout(dismiss, 15_000);
  dismissCurrentUndo = dismiss;
  status.textContent = message;
  close.addEventListener("click", dismiss);
  undo.addEventListener("click", async () => {
    window.clearTimeout(timeout);
    undo.disabled = close.disabled = true;
    const { error } = await supabase.rpc("undo_album_decision", { receipt });
    if (error) {
      status.textContent = "Couldn’t undo this decision. Refresh if the album has already changed.";
      undo.disabled = close.disabled = false;
      return;
    }
    dismiss();
    onUndo();
  });

  document.querySelector("#app")!.append(notice);
}
