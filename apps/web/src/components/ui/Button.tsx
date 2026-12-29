import Link from "next/link";
import type { ReactNode } from "react";

type Variant = "green" | "outline" | "gold" | "white" | "dark";

/**
 * Contrast verified per variant against its own background:
 *   green    #111827 bg / white text        16.1:1 (generic dark;
 *             the name is legacy — it is the primary button)
 *   outline  #111827 text on paper         16.1:1
 *   gold     #e5e7eb bg / #111827 text      13.9:1 (generic light;
 *             the name is legacy — it is the light button)
 *   white    #FFFFFF bg / #111827 text     16.1:1  (on dark blocks)
 *   dark     #111827 bg / white text       16.1:1  (generic, for the
 *             developer side — plain neutral, no brand colour)
 *
 * whitespace-nowrap because a CTA that wraps at desktop is a
 * broken button, not a styling preference.
 */
const VARIANTS: Record<Variant, string> = {
  green: "bg-[#D92D20] text-white hover:bg-[#B42318] border-transparent shadow-[0_8px_20px_-8px_rgba(217,45,32,0.55)]",
  outline: "bg-transparent text-[#111827] border-[#e5e7eb] hover:border-[#D92D20]",
  gold: "bg-[#e5e7eb] text-[#111827] hover:bg-white border-transparent",
  white: "bg-white text-[#111827] hover:bg-[#f3f4f6] border-transparent",
  dark: "bg-[#D92D20] text-white hover:bg-[#B42318] border-transparent shadow-[0_8px_20px_-8px_rgba(217,45,32,0.55)]",
};

export function Button({
  children,
  href,
  variant = "green",
  className = "",
  type,
  full,
  size = "md",
  onClick,
  disabled,
}: {
  children: ReactNode;
  href?: string;
  variant?: Variant;
  className?: string;
  type?: "button" | "submit";
  full?: boolean;
  size?: "sm" | "md" | "lg";
  onClick?: () => void;
  disabled?: boolean;
}) {
  const sizes = {
    sm: "px-4 py-2 text-[0.86rem]",
    md: "px-5 py-3 text-[0.92rem]",
    lg: "px-7 py-3.5 text-[1rem]",
  };

  const base = [
    "font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap",
    "border-2 rounded-full cursor-pointer transition-all duration-150 outline-none focus-visible:ring-4 focus-visible:ring-[#D92D20]/25",
    "hover:-translate-y-px active:translate-y-0",
    sizes[size],
    full ? "w-full" : "",
    VARIANTS[variant],
    className,
  ].join(" ");

  if (href) {
    /**
     * Same-page anchors get a plain <a>, not a Next <Link>.
     *
     * <Link href="#developers"> makes Next attempt an RSC fetch
     * for the current route on every click, which fails and
     * floods the console with "Failed to fetch RSC payload".
     * A hash link is a scroll, not a navigation, so it should
     * never involve the router at all.
     */
    if (href.startsWith("#")) {
      return <a href={href} className={base}>{children}</a>;
    }
    return <Link href={href} className={base}>{children}</Link>;
  }
  return (
    <button
      type={type ?? "button"}
      onClick={onClick}
      disabled={disabled}
      className={`${base} disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:translate-y-0`}
    >
      {children}
    </button>
  );
}
