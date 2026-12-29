// A small set of choices side by side: Elanor's segmented control, one pressed at a time.
// Pressing the chosen item again leaves it chosen.

import { SegmentedControl } from "@earendil-works/elanor-react";

export function Choice<V extends string>({
	label,
	value,
	options,
	onChange,
}: {
	readonly label: string;
	readonly value: V;
	readonly options: readonly { readonly value: V; readonly label: string }[];
	readonly onChange: (value: V) => void;
}) {
	return (
		<SegmentedControl.Root
			aria-label={label}
			density="compact"
			value={[value]}
			onValueChange={(group) => {
				const next = group[0];
				if (next !== undefined && next !== value) onChange(next as V);
			}}
		>
			{options.map((option) => (
				<SegmentedControl.Item key={option.value} value={option.value}>
					{option.label}
				</SegmentedControl.Item>
			))}
		</SegmentedControl.Root>
	);
}
