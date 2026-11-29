import { EnsIdentity } from "@lib/api/types/get-ens";
import { formatAddress } from "@utils/web3";

import {
  createAccountSearch,
  SEARCH_RESULT_LIMIT,
  searchAccounts,
} from "./searchAccounts";

// The address from issue #637, which isn't among the searchable accounts, and
// the account Fuse's fuzzy match returned for it instead.
const GATEWAY = "0x8a8053c21696f27ed305a03bd1efc5d068d91d0e";
const NEAR_MISS = "0x87861c87d2b8031d1f5028d00e6e37591ff70478";

const account = (
  id: string,
  extra: Partial<EnsIdentity> = {}
): EnsIdentity => ({
  id,
  idShort: id.slice(0, 6),
  ...extra,
});

const accounts = [
  account(NEAR_MISS),
  account("0x1111111111111111111111111111111111111111", {
    name: "titan-node.eth",
    twitter: "titannode",
    description: "Transcoding orchestrator",
  }),
  account("0xabcdef1111111111111111111111111111111111", {
    name: "mixed-case.eth",
  }),
  account("0x8a80aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
  account("0x2222222222222222222222222222222222222222", {
    name: "0xcafe.eth",
  }),
];

const runSearch = (query: string, list = accounts) =>
  searchAccounts(list, createAccountSearch(list), query);

const search = (query: string, list = accounts) =>
  runSearch(query, list).map((result) => result.id);

describe("searchAccounts", () => {
  it("returns nothing for empty input", () => {
    expect(search("")).toEqual([]);
    expect(search("   ")).toEqual([]);
  });

  describe("full address", () => {
    it("returns only the entered address when it isn't a known account", () => {
      expect(runSearch(GATEWAY)).toEqual([
        { id: GATEWAY, idShort: formatAddress(GATEWAY) },
      ]);
    });

    it("accepts any case, an invalid checksum and surrounding whitespace", () => {
      expect(search(` 0x${GATEWAY.slice(2).toUpperCase()}\n`)).toEqual([
        GATEWAY,
      ]);
      expect(search(`0X${GATEWAY.slice(2)}`)).toEqual([GATEWAY]);
      expect(search(`0x8A${GATEWAY.slice(4)}`)).toEqual([GATEWAY]);
    });

    it("accepts an address without the 0x prefix", () => {
      expect(search(GATEWAY.slice(2))).toEqual([GATEWAY]);
    });

    it("returns the known account, with its name, for a listed address", () => {
      const results = runSearch("0xABCDEF1111111111111111111111111111111111");
      expect(results).toHaveLength(1);
      expect(results[0].id).toBe("0xabcdef1111111111111111111111111111111111");
      expect(results[0].name).toBe("mixed-case.eth");
    });
  });

  describe("partial address", () => {
    it("matches by substring, not fuzzily", () => {
      expect(search("0x8a80")).toEqual([
        "0x8a80aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      ]);
      expect(search("0x8a8053c2")).toEqual([]);
    });

    it("also matches names that contain the hex", () => {
      expect(search("0xcafe")).toEqual([
        "0x2222222222222222222222222222222222222222",
      ]);
    });

    it("returns at most SEARCH_RESULT_LIMIT accounts", () => {
      const many = Array.from({ length: SEARCH_RESULT_LIMIT + 5 }, (_, i) =>
        account(`0x${i.toString(16).padStart(40, "0")}`)
      );
      expect(search("0x000", many)).toHaveLength(SEARCH_RESULT_LIMIT);
    });
  });

  it("fuzzy-matches names and social handles", () => {
    const titan = "0x1111111111111111111111111111111111111111";
    expect(search("titan")).toEqual([titan]);
    expect(search("titannode")).toEqual([titan]);
  });
});
