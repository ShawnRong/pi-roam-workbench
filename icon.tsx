// Theme-adaptive Pi Mosaic & Wire mark for Workbench (matches `icon.svg`).
// Above 24px it renders the full 4-layer 64x64 instrument tile (squircle, registration marks, 1.8px wire, mosaic).
// At 24px and under (sidebar, app switcher, menus) the tile and corner ticks drop away, the wireframe steps up to
// 2.2px, and it inherits `currentColor` to sit natively beside Elanor icons.

import type { SVGProps } from "react";

export interface WorkbenchIconProps extends SVGProps<SVGSVGElement> {
	readonly size?: number | string;
}

/** The Workbench mark. `size` defaults to 20, matching Elanor icons. */
export function WorkbenchIcon({ size = 20, ...props }: WorkbenchIconProps) {
	const named = props["aria-label"] != null || props["aria-labelledby"] != null;
	const rawSize = props.width ?? size;
	const numericSize = typeof rawSize === "number" ? rawSize : Number.parseFloat(String(rawSize));
	const compact = Number.isFinite(numericSize) && numericSize <= 24;
	return (
		<svg
			{...props}
			aria-hidden={props["aria-hidden"] ?? (named ? undefined : true)}
			data-workbench-icon=""
			fill="none"
			focusable={props.focusable ?? "false"}
			height={props.height ?? size}
			role={props.role ?? (named ? "img" : undefined)}
			viewBox={compact ? "8 8 48 48" : "0 0 64 64"}
			width={rawSize}
			xmlns="http://www.w3.org/2000/svg"
		>
			{compact ? null : (
				<>
					<rect
						fill="var(--pmw-bg, var(--semantic-color-background-surface, light-dark(#F7F7F5, #16181F)))"
						height="60"
						rx="14"
						stroke="var(--pmw-frame, var(--semantic-color-border-secondary, light-dark(#D4D7DF, #2B3240)))"
						strokeWidth="1.5"
						width="60"
						x="2"
						y="2"
					/>
					<path
						d="M10 13V10H13M54 13V10H51M10 51V54H13M54 51V54H51"
						stroke="var(--pmw-frame, var(--semantic-color-border-secondary, light-dark(#D4D7DF, #2B3240)))"
						strokeLinecap="round"
						strokeWidth="1.2"
					/>
				</>
			)}
			<g
				fill="none"
				stroke={
					compact
						? "var(--pmw-wire, currentColor)"
						: "var(--pmw-wire, var(--semantic-color-text-primary, light-dark(#1D2330, #B8C4D6)))"
				}
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth={compact ? "2.2" : "1.8"}
			>
				<rect height="36" rx="4" width="40" x="12" y="14" />
				<path d="M12 23H52M25 14V50M39 14V50" />
			</g>
			<rect fill="var(--pmw-coral, light-dark(#E26B63, #F08F88))" height="5" rx="0.8" width="5" x="16" y="28" />
			<rect fill="var(--pmw-coral, light-dark(#E26B63, #F08F88))" height="5" rx="0.8" width="5" x="16" y="34" />
			<rect fill="var(--pmw-coral, light-dark(#E26B63, #F08F88))" height="5" rx="0.8" width="5" x="16" y="40" />
			<rect fill="var(--pmw-yellow, light-dark(#DC9D26, #F1BE58))" height="5" rx="0.8" width="5" x="29.5" y="28" />
			<rect fill="var(--pmw-yellow, light-dark(#DC9D26, #F1BE58))" height="5" rx="0.8" width="5" x="29.5" y="34" />
			<rect fill="var(--pmw-blue, light-dark(#3683AA, #4D9ABF))" height="5" rx="0.8" width="5" x="43" y="28" />
		</svg>
	);
}
