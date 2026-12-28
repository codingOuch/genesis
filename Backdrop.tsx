import { Box, Mountain } from "lucide-react";
import { isStudio } from "./land";
import { run, ui } from "./world";

export function Backdrop({ disabled = false }: { disabled?: boolean }) {
  const studio = ui((s) => isStudio(s.world));
  const busy = ui((s) => s.busy);
  return (
    <div className="backdrops" role="group" aria-label="场景背景">
      {(["studio", "meadow"] as const).map((backdrop) => {
        const white = backdrop === "studio",
          selected = white === studio;
        return (
          <button
            key={backdrop}
            aria-pressed={selected}
            className={selected ? "selected" : ""}
            disabled={busy || disabled}
            onClick={() => {
              if (!selected) run([{ name: "setBackdrop", args: { backdrop } }]);
            }}
          >
            {white ? <Box /> : <Mountain />}
            {white ? "白模片场" : "山野草甸"}
          </button>
        );
      })}
    </div>
  );
}
