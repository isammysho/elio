import type { CSSProperties } from "react";

type ElioLogoProps = {
  size?: number;
  className?: string;
  label?: string;
};

export default function ElioLogo({
  size = 37,
  className = "",
  label = "ELIO",
}: ElioLogoProps) {
  const style = {
    width: size,
    height: size,
    borderRadius: Math.round(size * 0.34),
    "--elio-logo-scale": size / 37,
  } as CSSProperties;

  return (
    <span
      className={`brand-mark watchful-mark elio-logo ${className}`}
      style={style}
      role="img"
      aria-label={label}
    >
      <span className="watchful-eye">
        <i />
      </span>
      <span className="watchful-pulse" />
    </span>
  );
}
