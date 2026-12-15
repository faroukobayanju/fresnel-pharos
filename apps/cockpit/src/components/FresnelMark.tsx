import type { SVGProps } from 'react';

export interface FresnelMarkProps
  extends Omit<SVGProps<SVGSVGElement>, 'width' | 'height'> {
  size?: number;
  className?: string;
  spinOnHover?: boolean;
  title?: string;
}

/**
 * Six-sector stepped Fresnel lighthouse optic mark matching public/brand/fresnel-mark.svg.
 */
export function FresnelMark({
  size = 28,
  className = '',
  spinOnHover = false,
  title,
  ...rest
}: FresnelMarkProps) {
  const spinClasses = spinOnHover
    ? 'transition-transform duration-[600ms] [transition-timing-function:cubic-bezier(0.2,0.8,0.2,1)] hover:rotate-[60deg] group-hover:rotate-[60deg] motion-reduce:transition-none motion-reduce:hover:rotate-0 motion-reduce:group-hover:rotate-0'
    : '';

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
      className={`${spinClasses} ${className}`.trim()}
      {...rest}
    >
      {title ? <title>{title}</title> : null}
      <g fill="currentColor">
        <path d="M32 4 A28 28 0 0 1 54.48 15.27 L46.84 19.68 A19.2 19.2 0 0 0 34.4 12.95 L34.4 4.1 A28 28 0 0 0 32 4 Z" />
        <path d="M56.25 18 A28 28 0 0 1 56.25 46 L48.61 41.59 A19.2 19.2 0 0 0 48.61 22.41 Z" />
        <path d="M54.48 48.73 A28 28 0 0 1 34.4 59.9 L34.4 51.05 A19.2 19.2 0 0 0 46.84 44.32 Z" />
        <path d="M29.6 59.9 A28 28 0 0 1 9.52 48.73 L17.16 44.32 A19.2 19.2 0 0 0 29.6 51.05 Z" />
        <path d="M7.75 46 A28 28 0 0 1 7.75 18 L15.39 22.41 A19.2 19.2 0 0 0 15.39 41.59 Z" />
        <path d="M9.52 15.27 A28 28 0 0 1 29.6 4.1 L29.6 12.95 A19.2 19.2 0 0 0 17.16 19.68 Z" />
        <path
          fillRule="evenodd"
          d="M32 17.5 A14.5 14.5 0 1 1 31.999 17.5 Z M32 24.5 A7.5 7.5 0 1 0 32.001 24.5 Z"
        />
      </g>
    </svg>
  );
}
