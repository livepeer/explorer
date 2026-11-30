import Spinner from "@components/Spinner";
import {
  Box,
  Dialog,
  DialogContent,
  DialogTrigger,
  Flex,
  IconButton,
  Link as A,
  Text,
  TextField,
} from "@livepeer/design-system";
import { ArrowRightIcon, MagnifyingGlassIcon } from "@radix-ui/react-icons";
import { formatAddress } from "@utils/web3";
import { useAllEnsData } from "hooks";
import { useMemo, useState } from "react";

import { createAccountSearch, searchAccounts } from "./searchAccounts";

const Index = ({ css = {}, ...props }) => {
  const [search, setSearch] = useState("");
  const accounts = useAllEnsData();

  const fuse = useMemo(() => createAccountSearch(accounts), [accounts]);

  const searchMapping = useMemo(
    () => searchAccounts(accounts, fuse, search),
    [accounts, fuse, search]
  );

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          setSearch("");
        }
      }}
    >
      <DialogTrigger asChild>
        <IconButton
          size="3"
          aria-label="Orchestrator actions"
          css={{
            cursor: "pointer",
            marginLeft: "$3",
            opacity: 1,
            transition: "background-color .3s",
            border: "1px solid $neutral4",
            backgroundColor: "$neutral4",
            "&:hover": {
              backgroundColor: "hsla(0,100%,100%,.1)",
            },
          }}
        >
          <Box as={MagnifyingGlassIcon} css={{ width: 18, height: 18 }} />
        </IconButton>
      </DialogTrigger>
      <DialogContent
        css={{
          overflow: "auto",
          transition: "max-height 2s",
        }}
      >
        <Box
          css={{
            borderRadius: 10,
            display: "flex",
            alignItems: "center",
            width: "80vw",
            maxWidth: 700,
            position: "relative",
            marginTop: "$4",
            ...css,
          }}
          {...props}
        >
          <Box
            css={{
              position: "absolute",
              left: "$2",
              marginRight: "$1",
              display: "flex",
              alignItems: "center",
              backgroundColor: "transparent",
              padding: 0,
              width: "$5",
              height: "$5",
            }}
          >
            {accounts.length <= 0 ? (
              <Spinner />
            ) : (
              <Box
                as={MagnifyingGlassIcon}
                css={{
                  width: "$5",
                  height: "$5",
                  color: "$neutral9",
                }}
              />
            )}
          </Box>

          <TextField
            disabled={accounts.length <= 0}
            placeholder="Search orchestrators & delegators"
            type="search"
            css={{
              borderRadius: "$2",
              height: "$8",
              fontSize: "$5",
              paddingRight: "$3",
              paddingLeft: "$7",
              "&:-webkit-autofill::first-line": {
                fontSize: "$3",
              },
            }}
            onChange={(e) => setSearch(e.target.value)}
          />
        </Box>
        <Box
          css={{
            maxHeight: searchMapping.length > 0 ? 400 : 30,
            transition: "max-height 0.2s",
            overflow: "auto",
            marginTop: "$1",
          }}
        >
          {search.length > 1 && searchMapping.length <= 0 ? (
            <Flex css={{ marginTop: "$1" }}>
              <Text>No results found.</Text>
            </Flex>
          ) : (
            searchMapping
              .filter((account) => account.id)
              .map((account) => (
                <A key={account.id} href={`/accounts/${account.id}`}>
                  <Flex
                    css={{
                      cursor: "pointer",
                      borderRadius: "$2",
                      fontSize: "$5",
                      paddingTop: "$2",
                      paddingBottom: "$2",
                      paddingLeft: "$3",
                      paddingRight: "$3",
                      marginTop: "$1",
                      marginBottom: "$1",
                      backgroundColor: "$neutral3",
                      justifyContent: "space-between",
                      alignItems: "center",
                      "&:-webkit-autofill::first-line": {
                        fontSize: "$3",
                      },
                      "&:hover": {
                        backgroundColor: "$neutral4",
                      },
                    }}
                  >
                    <Flex>
                      <Text>
                        {account.name
                          ? `${account.name} (${formatAddress(account.id)})`
                          : formatAddress(account.id, 8, 6)}
                      </Text>
                    </Flex>
                    <Box as={ArrowRightIcon} />
                  </Flex>
                </A>
              ))
          )}
        </Box>
      </DialogContent>
    </Dialog>
  );
};
export default Index;
