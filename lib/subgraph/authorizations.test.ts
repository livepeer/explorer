import { fetchThirdPartyBonders } from "./authorizations";

const WALLET = "0xAbC0000000000000000000000000000000000001";
const reply = (body: unknown) =>
  jest.fn().mockResolvedValue({ ok: true, json: async () => body });

describe("fetchThirdPartyBonders", () => {
  it("lists by the granting wallet's address, newest first", async () => {
    const fetch = reply({
      data: {
        thirdPartyBonderAuthorizations: [
          { id: "a", bonder: "0xA", authorizedTimestamp: 1 },
          { id: "b", bonder: "0xB", authorizedTimestamp: 2 },
        ],
      },
    });
    global.fetch = fetch;
    expect(await fetchThirdPartyBonders(WALLET)).toEqual([
      { bonder: "0xb", authorizedAt: 2 },
      { bonder: "0xa", authorizedAt: 1 },
    ]);
    const { variables } = JSON.parse(fetch.mock.calls[0][1].body);
    expect(variables.delegator).toBe(WALLET.toLowerCase());
  });

  it("reads as none on a subgraph from before these were indexed", async () => {
    global.fetch = reply({
      errors: [
        {
          message: "Type `Query` has no field `thirdPartyBonderAuthorizations`",
        },
      ],
    });
    expect(await fetchThirdPartyBonders(WALLET)).toEqual([]);
  });

  it("doesn't hide other errors as an empty list", async () => {
    global.fetch = reply({
      errors: [
        {
          message: "Type `ThirdPartyBonderAuthorization` has no field `bonder`",
        },
      ],
    });
    await expect(fetchThirdPartyBonders(WALLET)).rejects.toThrow("no field");
  });
});
