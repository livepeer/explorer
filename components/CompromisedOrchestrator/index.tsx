import { LAYOUT_MAX_WIDTH } from "@layouts/constants";
import {
  CompromisedOrchestrator,
  getCompromisedOrchestrator,
  getReplacedOrchestrators,
} from "@lib/compromisedOrchestrators";
import { Box, Button, Container, Flex, Text } from "@livepeer/design-system";
import {
  ExclamationTriangleIcon,
  InfoCircledIcon,
} from "@radix-ui/react-icons";
import { formatAddress } from "@utils/web3";
import { useAccountInactiveQuery } from "apollo";
import { useAccountAddress, useEnsData } from "hooks";
import Link from "next/link";
import React from "react";

const useOrchestratorName = (entry: CompromisedOrchestrator | undefined) => {
  const identity = useEnsData(entry?.address);
  return identity?.name || entry?.name || formatAddress(entry?.address);
};

const Strong = ({ children }: { children: React.ReactNode }) => (
  <Box as="span" css={{ fontWeight: 700 }}>
    {children}
  </Box>
);

/** The operator's new orchestrator: its ENS name, and the address in full. */
const NewAddress = ({ address }: { address: string }) => {
  const identity = useEnsData(address);
  return (
    <>
      {identity.name && <Strong>{identity.name} </Strong>}
      <Box
        as="span"
        css={{
          fontFamily: "$mono",
          fontWeight: identity.name ? 400 : 700,
          wordBreak: "break-all",
        }}
      >
        {identity.name ? `(${address})` : address}
      </Box>
    </>
  );
};

const Notice = ({
  tone = "danger",
  title,
  children,
  actions,
  compact = false,
  css = {},
}: {
  tone?: "danger" | "info";
  title: React.ReactNode;
  children: React.ReactNode;
  actions?: React.ReactNode;
  compact?: boolean;
  css?: object;
}) => {
  const color = tone === "danger" ? "red" : "blue";
  return (
    <Flex
      role={tone === "danger" ? "alert" : "note"}
      css={{
        gap: "$3",
        alignItems: "flex-start",
        width: "100%",
        padding: compact ? "$3" : "$4",
        borderRadius: compact ? "$3" : 10,
        backgroundColor: `$${color}3`,
        border: `1px solid $${color}7`,
        ...css,
      }}
    >
      <Box
        as={tone === "danger" ? ExclamationTriangleIcon : InfoCircledIcon}
        aria-hidden="true"
        css={{
          color: `$${color}11`,
          flexShrink: 0,
          width: compact ? 16 : 20,
          height: compact ? 16 : 20,
          marginTop: 2,
        }}
      />
      <Box css={{ minWidth: 0, flex: 1 }}>
        <Box
          css={{
            color: `$${color}11`,
            fontSize: compact ? "$2" : "$4",
            fontWeight: 600,
            lineHeight: 1.4,
            marginBottom: "$1",
          }}
        >
          {title}
        </Box>
        <Text
          as="div"
          css={{
            color: "$hiContrast",
            fontSize: compact ? "$2" : "$3",
            lineHeight: 1.5,
          }}
        >
          {children}
        </Text>
        {actions && (
          <Flex css={{ gap: "$2", flexWrap: "wrap", marginTop: "$3" }}>
            {actions}
          </Flex>
        )}
      </Box>
    </Flex>
  );
};

const MoveStakeActions = ({
  entry,
  compact = false,
}: {
  entry: CompromisedOrchestrator;
  compact?: boolean;
}) => (
  <>
    {entry.newAddress && (
      <Button
        as={Link}
        href={`/accounts/${entry.newAddress}/orchestrating`}
        size={compact ? "2" : "3"}
        variant="primary"
      >
        View new orchestrator
      </Button>
    )}
    <Button
      as={Link}
      href="/orchestrators"
      size={compact ? "2" : "3"}
      variant={entry.newAddress ? "neutral" : "primary"}
      ghost={Boolean(entry.newAddress)}
    >
      {entry.newAddress
        ? "View all orchestrators"
        : "Choose another orchestrator"}
    </Button>
  </>
);

/**
 * Site-wide alert for a connected wallet whose stake is delegated to a
 * compromised orchestrator.
 */
export const CompromisedDelegateWarning = () => {
  const accountAddress = useAccountAddress();
  const { data } = useAccountInactiveQuery({
    variables: { id: accountAddress?.toLowerCase() ?? "" },
    pollInterval: 120000,
    skip: !accountAddress,
  });

  const delegateId = data?.delegator?.delegate?.id;
  const entry = getCompromisedOrchestrator(delegateId);
  const name = useOrchestratorName(entry);

  // The operator of the compromised orchestrator is not who this is for.
  const isOwnOrchestrator =
    delegateId?.toLowerCase() === accountAddress?.toLowerCase();

  if (!entry || isOwnOrchestrator) return null;

  return (
    <Container css={{ maxWidth: LAYOUT_MAX_WIDTH, marginBottom: "$5" }}>
      <Notice
        css={{ marginTop: "$5" }}
        title="Your orchestrator has been compromised"
        actions={<MoveStakeActions entry={entry} />}
      >
        <Box css={{ marginBottom: "$2" }}>
          You are delegated to <Strong>{name}</Strong> (
          {formatAddress(entry.address)}), whose keys were compromised. Your
          delegated stake is not known to be at risk, but rewards earned since
          the compromise may be. It is strongly recommended that you move your
          stake as soon as possible: it takes one transaction and there is no
          waiting period.
        </Box>
        {entry.newAddress ? (
          <Box>
            The operator&apos;s new orchestrator is{" "}
            <NewAddress address={entry.newAddress} />. Open it and choose
            &ldquo;Move Delegated Stake&rdquo;.
          </Box>
        ) : (
          <Box>
            The operator has not announced a new orchestrator yet. You can move
            your stake to any other orchestrator in the meantime.
          </Box>
        )}
      </Notice>
    </Container>
  );
};

/**
 * Warning for anyone looking at a compromised orchestrator. `compact` fits
 * the delegating widget.
 */
export const CompromisedOrchestratorNotice = ({
  address,
  compact = false,
  css = {},
}: {
  address: string | null | undefined;
  compact?: boolean;
  css?: object;
}) => {
  const entry = getCompromisedOrchestrator(address);
  const name = useOrchestratorName(entry);

  if (!entry) return null;

  return (
    <Notice
      compact={compact}
      css={css}
      title={
        compact
          ? "Delegating here is disabled in the Explorer"
          : "This orchestrator has been compromised"
      }
      actions={<MoveStakeActions entry={entry} compact={compact} />}
    >
      {compact ? (
        <Box>
          This orchestrator&apos;s keys were compromised, so the Explorer no
          longer offers delegating to it.
        </Box>
      ) : (
        <Box>
          The keys for <Strong>{name}</Strong> ({formatAddress(entry.address)})
          were compromised, so rewards earned here may be at risk.{" "}
          {entry.newAddress ? (
            <>
              The operator&apos;s new orchestrator is{" "}
              <NewAddress address={entry.newAddress} />.
            </>
          ) : (
            <>The operator has not announced a new orchestrator yet.</>
          )}
        </Box>
      )}
    </Notice>
  );
};

/** A replaced orchestrator's name, linking its old address. */
const ReplacedOrchestrator = ({
  entry,
}: {
  entry: CompromisedOrchestrator;
}) => {
  const name = useOrchestratorName(entry);
  return (
    <>
      <Strong>{name}</Strong> (
      <Box
        as={Link}
        href={`/accounts/${entry.address}/orchestrating`}
        css={{ color: "inherit", textDecoration: "underline" }}
      >
        {formatAddress(entry.address)}
      </Box>
      )
    </>
  );
};

/** Shown on the new orchestrator, so delegators can tell it is the right one. */
export const ReplacementOrchestratorNotice = ({
  address,
  css = {},
}: {
  address: string | null | undefined;
  css?: object;
}) => {
  const replaced = getReplacedOrchestrators(address);

  if (!replaced.length) return null;

  const several = replaced.length > 1;

  return (
    <Notice
      tone="info"
      css={css}
      title={
        several
          ? "Replaces compromised orchestrators"
          : "Replaces a compromised orchestrator"
      }
    >
      This is the new orchestrator from the {several ? "operators" : "operator"}{" "}
      of{" "}
      {replaced.map((entry, i) => (
        <React.Fragment key={entry.address}>
          {i > 0 && (i === replaced.length - 1 ? " and " : ", ")}
          <ReplacedOrchestrator entry={entry} />
        </React.Fragment>
      ))}
      , whose keys were compromised. If you were delegated{" "}
      {several ? "to one of them" : "there"}, you can use &ldquo;Move Delegated
      Stake&rdquo; to move your stake here.
    </Notice>
  );
};
