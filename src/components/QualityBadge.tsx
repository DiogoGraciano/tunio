import { Disc3, Sparkles } from "lucide-react";
import { cx, qualityTier } from "../lib/format";
import type { AudioQuality } from "../lib/types";

interface QualityBadgeProps {
  quality: AudioQuality;
  size?: "sm" | "md";
  className?: string;
}

export function QualityBadge({ quality, size = "md", className }: QualityBadgeProps) {
  const tier = qualityTier(quality);
  return (
    <span
      className={cx(
        "quality-badge",
        `quality-badge--${tier}`,
        size === "sm" && "quality-badge--sm",
        className,
      )}
      title={quality.label}
    >
      {tier === "hires" ? (
        <Sparkles size={size === "sm" ? 11 : 12} aria-hidden />
      ) : tier === "lossless" ? (
        <Disc3 size={size === "sm" ? 11 : 12} aria-hidden />
      ) : null}
      <span>{quality.label}</span>
    </span>
  );
}
