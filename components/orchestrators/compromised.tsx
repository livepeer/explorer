"use client";

import { Replace, ShieldAlert } from "lucide-react";
import Link from "next/link";

import { useIdentity } from "@/components/identity";
import { Badge, badgeVariants } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { shortAddress } from "@/lib/format";
import {
  type CompromisedOrchestrator,
  getCompromisedOrchestrator,
  getReplacedOrchestrators,
} from "@/lib/orchestrators/compromised";

/**
 * Its ENS name, else the address. No name is kept on record: an operator
 * who moves their ENS name to the new address means it to leave this one.
 */
export function useCompromisedName(entry: CompromisedOrchestrator | undefined) {
  const { name } = useIdentity(entry?.address ?? null);
  return name ?? shortAddress(entry?.address ?? "");
}

export function CompromisedBadge({
  address,
  className,
}: {
  address: string;
  className?: string;
}) {
  if (!getCompromisedOrchestrator(address)) return null;
  return (
    <Tooltip content="This orchestrator's keys were compromised. Delegating to it is strongly discouraged.">
      <Badge tone="negative" className={cn("cursor-default", className)}>
        Compromised
      </Badge>
    </Tooltip>
  );
}

/**
 * The operator's new orchestrator: its ENS name when it has one, and the
 * address in full, so it can be checked against what the operator posted.
 * A link when nothing else on the banner leads to its page.
 */
function NewOrchestrator({
  address,
  link = false,
}: {
  address: string;
  link?: boolean;
}) {
  const { name } = useIdentity(address);
  const content = (
    <>
      {name && <span className="font-medium">{name} </span>}
      <span className="font-mono break-all">
        {name ? `(${address})` : address}
      </span>
    </>
  );
  return link ? (
    <Link
      href={`/orchestrators/${address}`}
      className="text-foreground underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground"
    >
      {content}
    </Link>
  ) : (
    <span className="text-foreground">{content}</span>
  );
}

/**
 * On a compromised orchestrator's page. `onMove` is given when the wallet
 * is delegated here and there's somewhere to move to: one click opens the
 * switch to the operator's new orchestrator. Everyone else gets a link to
 * that orchestrator's page instead.
 */
export function CompromisedBanner({
  address,
  delegatedHere = false,
  onMove,
  className,
}: {
  address: string;
  delegatedHere?: boolean;
  onMove?: () => void;
  className?: string;
}) {
  const entry = getCompromisedOrchestrator(address);
  const name = useCompromisedName(entry);
  if (!entry) return null;
  return (
    <div
      role="alert"
      className={cn(
        "flex items-start gap-3 rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3",
        className
      )}
    >
      <ShieldAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-ui-body font-medium text-destructive">
          {delegatedHere
            ? "Your orchestrator has been compromised"
            : "This orchestrator has been compromised"}
        </p>
        <p className="text-ui-caption text-pretty text-muted-foreground">
          The keys for{" "}
          <span className="text-foreground">
            {name}
            {/* Its new orchestrator can carry the same name. */}
            {name !== shortAddress(entry.address) &&
              ` (${shortAddress(entry.address)})`}
          </span>{" "}
          were compromised.{" "}
          {delegatedHere
            ? "Your delegated stake is not known to be at risk, but rewards earned since the compromise may be. It is strongly recommended that you move your stake as soon as possible: it takes one transaction and there is no waiting period."
            : "Rewards earned here may be at risk, so the Explorer no longer offers delegating to it."}
        </p>
        <p className="text-ui-caption text-pretty text-muted-foreground">
          {entry.newAddress ? (
            <>
              The operator&apos;s new orchestrator is{" "}
              <NewOrchestrator
                address={entry.newAddress}
                link={Boolean(onMove)}
              />
              .
            </>
          ) : (
            <>
              The operator has not announced a new orchestrator yet.
              {delegatedHere &&
                " You can move your stake to any other orchestrator in the meantime."}
            </>
          )}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {entry.newAddress && onMove && (
            <Button size="sm" variant="primary" onClick={onMove}>
              Move stake to new orchestrator
            </Button>
          )}
          {entry.newAddress && !onMove && (
            <Link
              href={`/orchestrators/${entry.newAddress}`}
              className={buttonVariants({ size: "sm", variant: "primary" })}
            >
              View new orchestrator
            </Link>
          )}
          <Link
            href="/orchestrators"
            className={buttonVariants({
              size: "sm",
              variant: entry.newAddress ? "ghost" : "primary",
            })}
          >
            {entry.newAddress
              ? "All orchestrators"
              : "Choose another orchestrator"}
          </Link>
        </div>
      </div>
    </div>
  );
}

/** The compromised orchestrator's name, with its address to tell it apart. */
function ReplacedName({ entry }: { entry: CompromisedOrchestrator }) {
  const name = useCompromisedName(entry);
  const short = shortAddress(entry.address);
  return <>{name === short ? short : `${name} (${short})`}</>;
}

/**
 * A badge in the new orchestrator's header saying which address it
 * replaces, so delegators can tell it is the right one. It sits with the
 * status badges and opens the old address's page.
 */
export function ReplacesBadge({
  address,
  className,
}: {
  address: string;
  className?: string;
}) {
  const replaced = getReplacedOrchestrators(address);
  if (!replaced.length) return null;
  return (
    <>
      {replaced.map((entry) => (
        <Tooltip
          key={entry.address}
          content="This is the orchestrator's new address. The keys for its old one were compromised."
        >
          <Link
            href={`/orchestrators/${entry.address}`}
            className={cn(
              badgeVariants({ tone: "outline" }),
              "gap-1 transition-colors hover:bg-hover",
              className
            )}
          >
            <Replace className="size-3 text-muted-foreground" />
            Replaces{" "}
            <span className="font-mono">{shortAddress(entry.address)}</span>
          </Link>
        </Tooltip>
      ))}
    </>
  );
}

/**
 * On the new orchestrator, for a wallet still delegated to `entry`, a
 * compromised one it replaces: one click opens the switch to this
 * orchestrator.
 */
export function MoveHerePrompt({
  entry,
  onMove,
  className,
}: {
  entry: CompromisedOrchestrator;
  onMove: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col gap-3 rounded-md border border-hairline bg-hover px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6",
        className
      )}
    >
      <div className="flex min-w-0 items-start gap-3">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-ui-body font-medium">
            You&apos;re delegated to this orchestrator&apos;s old address
          </p>
          <p className="text-ui-caption text-pretty text-muted-foreground">
            The keys for{" "}
            <span className="text-foreground">
              <ReplacedName entry={entry} />
            </span>{" "}
            were compromised. It is strongly recommended that you move your
            stake here as soon as possible: it takes one transaction and there
            is no waiting period.
          </p>
        </div>
      </div>
      <Button
        size="sm"
        variant="primary"
        onClick={onMove}
        className="shrink-0 self-start sm:self-center"
      >
        Move stake here
      </Button>
    </div>
  );
}
