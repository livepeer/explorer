"use client";

import { useId } from "react";

import { Input } from "@/components/ui/misc";
import type { useAddressInput } from "@/lib/hooks/address-input";
import { parseRate } from "@/lib/orchestrators/manage";

/** The wallet that will call reward, typed or pasted. */
export function RewardCallerField({
  value,
  onChange,
  input,
  problem,
  disabled,
  label = "Reward caller's address or ENS name",
  autoFocus = true,
}: {
  value: string;
  onChange: (v: string) => void;
  label?: string;
  autoFocus?: boolean;
  input: ReturnType<typeof useAddressInput>;
  /** Why the address can't be used. */
  problem: string | null;
  disabled: boolean;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-ui-caption text-muted-foreground">{label}</span>
      <Input
        autoFocus={autoFocus}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="0x… or name.eth"
        aria-invalid={Boolean(problem)}
        className="font-mono"
      />
      {problem ? (
        <span role="alert" className="text-ui-caption text-destructive">
          {problem}
        </span>
      ) : input.resolving ? (
        <span className="text-ui-caption text-muted-foreground">
          Looking up that name…
        </span>
      ) : (
        input.ens &&
        input.resolved && (
          <span className="font-mono text-ui-caption break-all text-muted-foreground">
            {input.resolved}
          </span>
        )
      )}
    </label>
  );
}

/** One percentage, with who gets what under it. */
export function RateField({
  label,
  value,
  onChange,
  split,
  disabled,
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  /** Says how a rate divides what's earned, in contract units. */
  split: (rate: number) => string;
  disabled: boolean;
  autoFocus?: boolean;
}) {
  const id = useId();
  const rate = parseRate(value);
  const invalid = value !== "" && rate == null;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-ui-caption text-muted-foreground">
        {label}
      </label>
      <div className="relative">
        <Input
          id={id}
          autoFocus={autoFocus}
          inputMode="decimal"
          autoComplete="off"
          disabled={disabled}
          value={value}
          aria-invalid={invalid}
          aria-describedby={`${id}-split`}
          onChange={(e) => {
            const v = e.target.value.replace(/,/g, ".");
            if (/^\d*\.?\d{0,4}$/.test(v)) onChange(v);
          }}
          className="pr-8 tabular-nums"
        />
        <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-ui-body text-muted-foreground">
          %
        </span>
      </div>
      <span
        id={`${id}-split`}
        className={
          invalid
            ? "text-ui-caption text-destructive"
            : "text-ui-caption text-muted-foreground"
        }
      >
        {invalid
          ? "Enter a percentage from 0 to 100"
          : rate != null
          ? split(rate)
          : "\u00a0"}
      </span>
    </div>
  );
}
