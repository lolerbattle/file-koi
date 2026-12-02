import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

function Base({ children, ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

export function LogoMark(props: IconProps) {
  return (
    <svg viewBox="0 0 36 36" aria-hidden="true" {...props}>
      <rect width="36" height="36" rx="9" fill="currentColor" />
      <path
        d="M18 7.5 27 12.75v10.5L18 28.5 9 23.25v-10.5L18 7.5Z"
        fill="none"
        stroke="white"
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
      <path d="M18 18v10.5" stroke="white" strokeWidth="2.6" />
    </svg>
  );
}

export function UploadIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M7 18a4.5 4.5 0 0 1-.6-8.96 6 6 0 0 1 11.48 1.46A3.75 3.75 0 0 1 17.25 18" />
      <path d="M12 12v8M9 15l3-3 3 3" />
    </Base>
  );
}

export function ConvertIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M17 4l3 3-3 3M20 7H8M7 20l-3-3 3-3M4 17h12" />
    </Base>
  );
}

export function AnnotateIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M4 20h4L18.5 9.5a2.12 2.12 0 0 0-3-3L5 17v3Z" />
      <path d="M13.5 8.5l2 2M14 20h6" />
    </Base>
  );
}

export function ImageToolsIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M5 7h14M5 12h14M5 17h14" />
      <circle cx="9" cy="7" r="1.5" fill="currentColor" />
      <circle cx="15" cy="12" r="1.5" fill="currentColor" />
      <circle cx="10" cy="17" r="1.5" fill="currentColor" />
    </Base>
  );
}

export function CombineIcon(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="8" y="7" width="11" height="14" rx="2" />
      <path d="M16 4H7a2 2 0 0 0-2 2v11" />
    </Base>
  );
}

export function LibraryIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M3.5 8V6.5a2 2 0 0 1 2-2h3.6l2 2.5h7.4a2 2 0 0 1 2 2V8" />
      <path d="M3.5 8h17l-1.3 9.6a2 2 0 0 1-2 1.9H6.8a2 2 0 0 1-2-1.9L3.5 8Z" />
    </Base>
  );
}

export function ArrowRightIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </Base>
  );
}

export function ShieldIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M12 3l7 3v5.5c0 4.5-3 8-7 9.5-4-1.5-7-5-7-9.5V6l7-3Z" />
      <path d="M9 12l2 2 4-4" />
    </Base>
  );
}

export function BoltIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M13 3 5 13.5h6L10 21l8-10.5h-6L13 3Z" />
    </Base>
  );
}

export function MenuIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </Base>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M6 6l12 12M18 6 6 18" />
    </Base>
  );
}

export function FileIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" />
      <path d="M14 3v5h5" />
    </Base>
  );
}
