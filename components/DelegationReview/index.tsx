import { Box, Flex, Text } from "@livepeer/design-system";
import { InfoCircledIcon } from "@radix-ui/react-icons";
import type { DelegationNote } from "hooks/useDelegationReview";

const TONES: Record<DelegationNote["tone"], object> = {
  neutral: {
    color: "$neutral11",
    backgroundColor: "$neutral3",
    boxShadow: "$colors$neutral5 0px 0px 0px 1px inset",
  },
  warning: {
    color: "$yellow11",
    backgroundColor: "$yellow3",
    boxShadow: "$colors$yellow6 0px 0px 0px 1px inset",
  },
};

const DelegationReview = ({
  note,
  css,
}: {
  note?: DelegationNote | null;
  css?: object;
}) => {
  if (!note) return null;

  return (
    <Flex
      css={{
        alignItems: "flex-start",
        gap: "$2",
        borderRadius: "$2",
        paddingTop: "$2",
        paddingBottom: "$2",
        paddingLeft: "$3",
        paddingRight: "$3",
        fontSize: "$2",
        lineHeight: 1.5,
        ...TONES[note.tone],
        ...css,
      }}
    >
      <Box css={{ display: "flex", flexShrink: 0, marginTop: 3 }}>
        <InfoCircledIcon aria-hidden />
      </Box>
      <Text
        css={{ color: "inherit", fontSize: "inherit", lineHeight: "inherit" }}
      >
        {note.message}
      </Text>
    </Flex>
  );
};

export default DelegationReview;
