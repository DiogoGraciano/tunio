import { useEffect, useState } from "react";
import { coverVariant, cx, initialsOf } from "../lib/format";

interface CoverArtProps {
  seed: string;
  title: string;
  src?: string | null;
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  className?: string;
  rounded?: "sm" | "md" | "lg";
}

export function CoverArt({ seed, title, src, size = "md", className, rounded }: CoverArtProps) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);

  const showImage = Boolean(src) && !failed;
  return (
    <div
      className={cx(
        "cover",
        `cover--${size}`,
        `cover--v${coverVariant(seed || title)}`,
        rounded && `cover--rounded-${rounded}`,
        className,
      )}
      aria-hidden={showImage ? undefined : true}
    >
      {showImage ? (
        <img src={src ?? undefined} alt="" loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <>
          <span className="cover__initials">{initialsOf(title)}</span>
          <span className="cover__disc" />
        </>
      )}
    </div>
  );
}
