"use client";

import { useState } from "react";
import CombineTool from "./combine-tool";
import { PDF_KIND, PPTX_KIND } from "./kinds";

const KINDS = [PDF_KIND, PPTX_KIND];

/**
 * PDF / PowerPoint switch. Both tools stay mounted (one is just hidden), so
 * switching back and forth doesn't lose the files you've already added.
 */
export default function Combine() {
  const [active, setActive] = useState(KINDS[0].id);

  return (
    <div>
      <div role="tablist" aria-label="File type" className="inline-flex rounded-full border border-zinc-200 bg-white p-1">
        {KINDS.map((k) => (
          <button
            key={k.id}
            type="button"
            role="tab"
            id={`combine-tab-${k.id}`}
            aria-selected={active === k.id}
            aria-controls={`combine-panel-${k.id}`}
            onClick={() => setActive(k.id)}
            className={`rounded-full px-5 py-2 text-sm font-medium transition ${
              active === k.id ? "bg-zinc-900 text-white" : "text-zinc-600 hover:text-zinc-900"
            }`}
          >
            {k.label}
          </button>
        ))}
      </div>
      {KINDS.map((k) => (
        <div
          key={k.id}
          role="tabpanel"
          id={`combine-panel-${k.id}`}
          aria-labelledby={`combine-tab-${k.id}`}
          hidden={active !== k.id}
          className="mt-6"
        >
          <CombineTool kind={k} />
        </div>
      ))}
    </div>
  );
}
