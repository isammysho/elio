"use client";

import { Sun, Palette } from "lucide-react";

export default function ThemeControl({
  appearance = false,
}: {
  appearance?: boolean;
}) {
  if (appearance) {
    return (
      <section className="elio-appearance-card rounded-2xl border p-6">
        <div className="flex items-center gap-3">
          <div className="elio-appearance-icon flex h-10 w-10 items-center justify-center rounded-xl">
            <Palette size={19} />
          </div>
          <div>
            <h2 className="font-bold">Appearance</h2>
            <p className="text-sm">
              ELIO uses a consistent light appearance.
            </p>
          </div>
        </div>

        <div className="elio-theme-option mt-5 flex min-h-[58px] items-center gap-3 rounded-xl border p-4 text-sm font-semibold">
          <Sun size={20} />
          <span>Light mode</span>
          <span className="ml-auto text-xs font-medium">Enabled</span>
        </div>
      </section>
    );
  }

  return (
    <div
      className="elio-theme-trigger flex h-10 w-10 items-center justify-center rounded-xl border"
      aria-label="Light mode enabled"
      title="Light mode"
    >
      <Sun size={18} />
    </div>
  );
}
