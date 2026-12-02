import type { ReactNode } from "react";
import type { Tool } from "@/lib/annotate/types";

/** Simple line icons (24×24) for Annotate's toolbar. */
export function Icon({ children, className = "size-5" }: { children: ReactNode; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const TOOL_ICONS: Record<Tool, ReactNode> = {
  select: <path d="M5 3l14 8-6 1.6L10 19z" />,
  highlight: (
    <>
      <path d="M4 20h16" />
      <path d="M8 16l-2-2 8.5-8.5a2.1 2.1 0 0 1 3 3L9 17z" />
      <path d="M6 14l-2 3h4" />
    </>
  ),
  underline: (
    <>
      <path d="M7 4v6a5 5 0 0 0 10 0V4" />
      <path d="M5 20h14" />
    </>
  ),
  strike: (
    <>
      <path d="M16 6.5A4.5 3.5 0 0 0 12 4c-2.5 0-4.5 1.3-4.5 3.2 0 1.6 1.2 2.4 3 2.8" />
      <path d="M4 12h16" />
      <path d="M8 17.5c.8 1.6 2.3 2.5 4.2 2.5 2.6 0 4.6-1.3 4.6-3.3 0-.9-.4-1.6-1-2.2" />
    </>
  ),
  "note-highlight": (
    <>
      <path d="M4 20h7" />
      <path d="M7 15l-1.5-1.5L12 7a1.8 1.8 0 0 1 2.5 2.5L8 16z" />
      <path d="M15 14h6v5h-3l-2 2v-2h-1z" />
    </>
  ),
  sticky: (
    <>
      <path d="M5 4h14v10l-6 6H5z" />
      <path d="M13 20v-6h6" />
      <path d="M8.5 8.5h7M8.5 11.5h4" />
    </>
  ),
  text: (
    <>
      <path d="M5 6V4h14v2" />
      <path d="M12 4v16" />
      <path d="M9 20h6" />
    </>
  ),
  pen: (
    <>
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4z" />
      <path d="M14.5 5.5l3 3" />
    </>
  ),
  eraser: (
    <>
      <path d="M7 20h13" />
      <path d="M4.5 15.5l9-9a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L11 19H8z" />
      <path d="M9 11l5 5" />
    </>
  ),
  rect: <rect x="4" y="6" width="16" height="12" rx="1" />,
  ellipse: <ellipse cx="12" cy="12" rx="8.5" ry="6.5" />,
  arrow: (
    <>
      <path d="M5 19L19 5" />
      <path d="M10 5h9v9" />
    </>
  ),
  line: <path d="M5 19L19 5" />,
};

export const UndoIcon = (
  <>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </>
);
export const RedoIcon = (
  <>
    <path d="m15 14 5-5-5-5" />
    <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
  </>
);
export const SearchIcon = (
  <>
    <circle cx="11" cy="11" r="6.5" />
    <path d="M20 20l-4.2-4.2" />
  </>
);
export const SidebarIcon = (
  <>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <path d="M9 4.5v15" />
  </>
);
export const NotesIcon = (
  <>
    <path d="M5 5h14v10H10l-5 4z" />
    <path d="M8.5 9h7M8.5 12h4" />
  </>
);
export const TrashIcon = (
  <>
    <path d="M4 7h16" />
    <path d="M10 11v6M14 11v6" />
    <path d="M6 7l1 13h10l1-13" />
    <path d="M9 7V4h6v3" />
  </>
);
export const DownloadIcon = (
  <>
    <path d="M12 4v11" />
    <path d="m7 10 5 5 5-5" />
    <path d="M5 20h14" />
  </>
);
export const CloseIcon = <path d="M6 6l12 12M18 6 6 18" />;
export const ChevronUp = <path d="m6 15 6-6 6 6" />;
export const ChevronDown = <path d="m6 9 6 6 6-6" />;
